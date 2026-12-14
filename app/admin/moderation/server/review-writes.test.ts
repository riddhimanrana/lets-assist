import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { contentEffect } from "../content-effects";

const id = "11111111-1111-4111-8111-111111111111";
const actor = "22222222-2222-4222-8222-222222222222";
const member = "33333333-3333-4333-8333-333333333333";
const target = "44444444-4444-4444-8444-444444444444";
const revision = "2026-12-01T00:00:00.000Z";
type Row = Record<string, unknown>;
let records: Record<string, Row>;
let admin = true;
let beforeWrite: ((row: Row) => void) | undefined;
let clientReads = 0;
let failed = false;
let accepted = true;
let receipt: { data: unknown; error: unknown };
const notifications: unknown[] = [];
const calls: { name: string; args: Row }[] = [];
const writes: string[] = [];
const projection: string[] = [];
const auth = async () => ({ isAdmin: admin, userId: admin ? actor : null });
const client = {
  rpc: async (name: string, args: Row) => {
    calls.push({ name, args });
    return receipt;
  },
  from: (table: string) => {
    const matches: ((row: Row) => boolean)[] = [];
    let update: Row | undefined;
    function read(single: boolean) {
      const row = records[table];
      if (update && row) beforeWrite?.(row);
      if (failed)
        return { data: null, error: { message: "Private backend error" } };
      if (!row || !matches.every((fn) => fn(row)))
        return { data: single ? null : [], error: null };
      if (update) {
        writes.push(table);
        Object.assign(row, update);
      }
      const snapshot = { ...row };
      return { data: single ? snapshot : [snapshot], error: null };
    }
    const query = {
      select: (columns: string) => {
        projection.push(columns);
        return query;
      },
      update: (next: Row) => {
        update = next;
        return query;
      },
      eq: (key: string, value: unknown) => {
        matches.push((row) => row[key] === value);
        return query;
      },
      is: (key: string, value: null) => {
        matches.push((row) => row[key] === value);
        return query;
      },
      or: (filter: string) => {
        expect(filter).toBe("verified.eq.false,verified.is.null");
        matches.push((row) => row.verified === false || row.verified === null);
        return query;
      },
      maybeSingle: async () => read(true),
      single: async () => read(true),
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve(read(false)).then(resolve),
    };
    return query;
  },
};

mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => {
    clientReads++;
    return client;
  },
}));
mock.module("@/app/admin/actions", () => ({ checkSuperAdmin: auth }));
mock.module("@/app/admin/server/auth", () => ({ checkSuperAdmin: auth }));
mock.module("@/app/admin/server/shared", () => ({
  createServerNotification: async (...args: unknown[]) => {
    notifications.push(args);
  },
}));
mock.module("@/services/admin-notifications", () => ({
  notifyAdminsBatched: async (args: unknown) => {
    notifications.push(args);
  },
}));
mock.module("@/services/notifications-server", () => ({
  createNotificationForUser: async (payload: Row, user: string) => {
    notifications.push({ payload, user });
    return { success: accepted };
  },
}));
mock.module("@/app/admin/moderation/server/notifications", () => ({
  notifyContentOwnerOfModeration: async (payload: Row) => {
    notifications.push(payload);
    return accepted;
  },
  notifyReporterOfReportUpdate: async (payload: Row) => {
    notifications.push(payload);
    return { notification: "created", email: "skipped" };
  },
}));
const { updateOrganizationVerifiedStatus: verify } =
  await import("../../server/organizations");
const { sendReportFeedback: feedback, updateContentReportStatus: decide } =
  await import("./reports");
const { updateFlaggedContentStatus: decideFlag } = await import("./queues");
const { takeModeratorAction: act, takeFlaggedContentAction: actOnFlag } =
  await import("./enforcement");
const { saveReportTriage: triage } = await import("./report-triage");

const confirmed = {
  id,
  status: "resolved",
  content_id: target,
  content_type: "project",
  changed: true,
  contentChanged: true,
  notificationCreated: false,
};
beforeEach(() => {
  admin = true;
  failed = false;
  accepted = true;
  clientReads = 0;
  beforeWrite = undefined;
  calls.length = notifications.length = writes.length = projection.length = 0;
  receipt = { data: { ...confirmed }, error: null };
  const item = {
    id,
    status: "pending",
    reviewed_by: null,
    reviewed_at: null,
    content_id: target,
    content_type: "project",
  };
  records = {
    content_reports: {
      ...item,
      reporter_id: member,
      description: "Stored description",
      reason: "Stored reason",
      updated_at: revision,
      resolution_notes: null,
    },
    content_flags: {
      ...item,
      status: null,
      flag_type: "spam",
      review_notes: null,
    },
    organizations: {
      id,
      verified: null,
      created_by: member,
      name: "Synthetic",
      username: "synthetic",
    },
  };
});
afterAll(() => mock.restore());

test("no service access or notifications when fresh admin identity is missing", async () => {
  admin = false;
  for (const result of await Promise.all([
    verify(id, true),
    decide(id, "resolved"),
    act(id, "block_content"),
    actOnFlag(id, "warn_user"),
    decideFlag(id, "blocked"),
    feedback(id, member, "text", "resolved"),
  ]))
    expect(result).toMatchObject({
      error: expect.stringContaining("Unauthorized"),
    });
  expect(clientReads).toBe(0);
  expect(notifications).toHaveLength(0);
});
test("forged action values and broken IDs are rejected before service access", async () => {
  for (const result of await Promise.all([
    act(id, "forged" as "warn_user"),
    decide(id, "invented" as "resolved"),
    actOnFlag("x", "block_content"),
    verify(id, "yes" as unknown as boolean),
    decideFlag(id, "dismissed", "x".repeat(10001)),
  ]))
    expect(result).toMatchObject({ error: expect.stringContaining("Invalid") });
  expect(clientReads).toBe(0);
});
test("a forged recipient cannot redirect feedback or modify the report", async () => {
  expect(await feedback(id, actor, "Reply", "resolved")).toMatchObject({
    error: expect.stringContaining("reporter"),
  });
  expect(writes).toHaveLength(0);
  expect(notifications).toHaveLength(0);
});
test("feedback uses the saved summary, recipient and revision once", async () => {
  const original = {
    description: "Client supplied",
    reason: "Client supplied",
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(
      await feedback(id, member, "Reply", "investigating", original),
    ).toEqual({ success: true });
    expect(notifications).toHaveLength(1);
    expect(writes).toHaveLength(1);
  }
  expect(notifications[0]).toMatchObject({
    user: member,
    payload: {
      dedupeKey:
        "report-feedback:" + id + ":" + records.content_reports.updated_at,
      data: {
        reportDescription: "Stored description",
        reportReason: "Stored reason",
        status: "under_review",
      },
    },
  });
  expect(
    projection.every((p) => !p.includes("*") && !p.includes("request_")),
  ).toBe(true);
});
test("detached reporters stay detached and skipped preferences are explicit", async () => {
  records.content_reports.reporter_id = null;
  expect(await feedback(id, null, "Note", "resolved")).toEqual({
    success: true,
  });
  expect(notifications).toHaveLength(0);
  records.content_reports.reporter_id = member;
  accepted = false;
  expect(await feedback(id, member, "Update", "resolved")).toMatchObject({
    notificationWarning: expect.stringContaining("disabled"),
  });
});
test("a stale revision with the same status cannot overwrite another reviewer", async () => {
  beforeWrite = (row) => {
    row.updated_at = "2026-12-02T00:00:00Z";
  };
  expect(await decide(id, "resolved")).toMatchObject({
    error: expect.stringContaining("changed"),
  });
  expect(writes).toHaveLength(0);
  expect(notifications).toHaveLength(0);
});
test("a concurrent reporter detachment cancels the write and delivery", async () => {
  beforeWrite = (row) => {
    row.reporter_id = null;
  };
  expect(
    await feedback(id, member, "Private update", "resolved"),
  ).toMatchObject({ error: expect.stringContaining("changed") });
  expect(notifications).toHaveLength(0);
});
test("confirmed decisions do not send a second notification on replay", async () => {
  await decide(id, "resolved", "Reviewed");
  expect(await decide(id, "resolved", "Reviewed")).toMatchObject({
    message: "Report already up to date.",
  });
  expect(writes).toHaveLength(1);
  expect(notifications).toHaveLength(1);
});
test("organization verification accepts null, but a missing organization is never a success", async () => {
  for (const next of [true, true, false, false])
    expect(await verify(id, next)).toEqual({ success: true });
  expect(writes).toHaveLength(2);
  expect(notifications).toHaveLength(2);
  expect(await verify(target, false)).toMatchObject({
    error: expect.stringContaining("confirm"),
  });
});
test("errors do not expose backend context or claim delivery", async () => {
  failed = true;
  for (const result of await Promise.all([
    verify(id, true),
    decide(id, "resolved"),
    decideFlag(id, "dismissed"),
    act(id, "warn_user"),
  ])) {
    expect(result).toHaveProperty("error");
    expect(JSON.stringify(result)).not.toContain("Private backend");
  }
  expect(notifications).toHaveLength(0);
});
test("an escalation appears in the escalated queue and preserves history on a retry", async () => {
  records.content_reports.resolution_notes = "Earlier";
  const reason = "Investigate\n[Action taken] user input";
  expect(await act(id, "escalate_to_legal", reason)).toMatchObject({
    success: true,
  });
  expect(records.content_reports.status).toBe("escalated");
  expect(records.content_reports.resolution_notes).toContain("Earlier");
  expect(await act(id, "escalate_to_legal", reason)).toMatchObject({
    unchanged: true,
  });
  expect(writes).toHaveLength(1);
});
test("warnings are deduplicated and stale null flag decisions are rejected", async () => {
  await actOnFlag(id, "warn_user", "Warning");
  await actOnFlag(id, "warn_user", "Warning");
  expect(notifications).toHaveLength(1);
  records.content_flags.status = null;
  beforeWrite = (row) => {
    row.status = "blocked";
  };
  expect(await decideFlag(id, "dismissed")).toMatchObject({
    error: expect.stringContaining("changed"),
  });
  expect(writes).toHaveLength(1);
});
test("one RPC owns enforcement and sends only to the subject in the receipt", async () => {
  await act(id, "block_content", "Reason");
  expect(calls).toEqual([
    {
      name: "enforce_admin_content_action",
      args: {
        p_queue: "reports",
        p_actor_id: actor,
        p_item_id: id,
        p_action: "block_content",
        p_reason: "Reason",
      },
    },
  ]);
  expect(notifications[0]).not.toHaveProperty("reason", "Reason");
  expect(notifications[0]).toMatchObject({
    decisionEmailKey: "moderation/reports/" + id,
    contentId: target,
    contentType: "project",
  });
  expect(writes).toHaveLength(0);
});
test("both flag entry points require a confirmed content change before contacting the owner", async () => {
  receipt.data = { ...confirmed, status: "blocked", contentChanged: false };
  await decideFlag(id, "blocked");
  receipt.data = {
    ...confirmed,
    status: "blocked",
    changed: false,
    contentChanged: false,
  };
  expect(await actOnFlag(id, "block_content")).toMatchObject({
    unchanged: true,
  });
  expect(calls.map((c) => c.args.p_queue)).toEqual(["flags", "flags"]);
  expect(notifications).toHaveLength(0);
});
test("rejected and inconsistent receipts never send owner notifications", async () => {
  for (const data of [
    null,
    { ...confirmed, id: member },
    { ...confirmed, status: "blocked" },
    { ...confirmed, changed: false },
    { ...confirmed, private: "Unexpected field" },
  ]) {
    receipt.data = data;
    expect(await act(id, "remove_content")).toHaveProperty("error");
  }
  receipt = {
    data: null,
    error: { code: "P0001", message: "Private backend error" },
  };
  expect(await act(id, "remove_content")).toMatchObject({
    error: expect.stringContaining("already"),
  });
  expect(notifications).toHaveLength(0);
});
test("the durable in-app receipt survives an email failure and a lost response never re-sends", async () => {
  accepted = false;
  receipt.data = { ...confirmed, notificationCreated: true };
  expect(await act(id, "block_content")).toMatchObject({
    success: true,
    notificationWarning: undefined,
  });
  receipt.data = { ...confirmed, changed: false, contentChanged: false };
  expect(await act(id, "block_content")).toMatchObject({ unchanged: true });
  expect(notifications).toHaveLength(1);
});
test("a stale report screen cannot change a closed decision", async () => {
  records.content_reports.status = "closed";
  expect(await act(id, "dismiss")).toMatchObject({
    error: expect.stringContaining("closed"),
  });
  expect(await decide(id, "dismissed")).toMatchObject({
    error: expect.stringContaining("closed"),
  });
  expect(writes).toHaveLength(0);
  expect(notifications).toHaveLength(0);
});
test("manual dismissal cannot overwrite an enforced or confirmed flag", async () => {
  for (const current of ["blocked", "confirmed"]) {
    records.content_flags.status = current;
    expect(await decideFlag(id, "dismissed")).toMatchObject({
      error: expect.stringContaining("already"),
    });
  }
  expect(writes).toHaveLength(0);
});
test("notification failure is distinct from transaction failure", async () => {
  accepted = false;
  expect(await act(id, "block_content")).toMatchObject({
    success: true,
    notificationWarning: expect.stringContaining("unconfirmed"),
  });
});
test("admin and owner copy describe the actual operation for each subject", () => {
  expect(contentEffect("organization")?.label).toBe("Remove verification");
  expect(contentEffect("profile")?.past).toBe("made private");
  expect(contentEffect("project")?.label).toBe("Unlist and pause signups");
  expect(contentEffect("other")).toBeNull();
});
test("AI triage never closes a report or overwrites a decision made while the model ran", async () => {
  const snapshot = {
    id,
    status: "pending",
    reviewed_by: null,
    updated_at: revision,
  };
  const patch = {
    priority: "normal",
    status: "under_review",
    ai_metadata: {},
    updated_at: "2026-12-02T00:00:00Z",
  };
  const db = client as unknown as Parameters<typeof triage>[0];
  expect(await triage(db, snapshot, { ...patch, status: "resolved" })).toBe(
    "stale",
  );
  expect(await triage(db, { ...snapshot, status: "escalated" }, patch)).toBe(
    "stale",
  );
  beforeWrite = (row) => {
    row.reviewed_by = actor;
  };
  expect(await triage(db, snapshot, patch)).toBe("stale");
  expect(writes).toHaveLength(0);
  beforeWrite = undefined;
  records.content_reports.reviewed_by = null;
  expect(await triage(db, snapshot, patch)).toBe("saved");
  expect(await triage(db, snapshot, patch)).toBe("stale");
  expect(writes).toHaveLength(1);
});
