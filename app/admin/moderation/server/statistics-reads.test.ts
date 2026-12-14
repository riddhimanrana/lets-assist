import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { AuthUser } from "@/lib/supabase/types";

import { emptyQueueSnapshot } from "../../queue-snapshot.test-fixture";

let actor: AuthUser | null;
let requiresMfa = false;
let response: { data: unknown; error: unknown };
let rejects = false;
const reads: Array<{ name: string; args: Record<string, unknown> }> = [];
const authOptions: unknown[] = [];
const privateError = {
  code: "XX000",
  message: "Synthetic private backend context",
};

mock.module("@/lib/safe-console", () => ({
  safeConsole: { error() {}, warn() {}, info() {} },
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async (options: { checkMfa?: boolean }) => {
    authOptions.push(options);
    if (requiresMfa && options.checkMfa) {
      return { user: null, error: null, requiresMfa: true };
    }
    return { user: actor, error: null };
  },
}));
const { checkSuperAdmin } = await import("@/app/admin/server/auth");
mock.module("@/app/admin/actions", () => ({ checkSuperAdmin }));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => {
    throw new Error("Statistics must not use a browser/session query fallback");
  },
}));
mock.module("@/services/admin-notifications", () => ({
  notifyAdminsBatched: async () => {
    throw new Error("Read must not notify");
  },
}));
mock.module("@/services/notifications-server", () => ({
  createNotificationForUser: async () => {
    throw new Error("Read must not notify");
  },
}));
mock.module("@/app/admin/moderation/server/notifications", () => ({
  notifyContentOwnerOfModeration: async () => {
    throw new Error("Read must not notify");
  },
  notifyReporterOfReportUpdate: async () => {
    throw new Error("Read must not notify");
  },
}));
mock.module("@/app/admin/moderation/server/content-decision", () => ({
  enforceContent: async () => {
    throw new Error("Read must not mutate");
  },
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    async rpc(name: string, args: Record<string, unknown>) {
      reads.push({ name, args });
      if (rejects) throw new Error(privateError.message);
      return response;
    },
    from() {
      throw new Error("Queue reads cannot fall back to unbounded table scans");
    },
  }),
}));

const { getContentReportsStats, getContentReports } = await import("./reports");
const { getModerationStats, getFlaggedContent } = await import("./queues");
const { updateTrustedMemberStatus, addTrustedMember } =
  await import("../../server/trusted-members");
const methods = [getContentReportsStats, getModerationStats];

function user(
  app_metadata: Record<string, unknown>,
  user_metadata: Record<string, unknown> = {},
): AuthUser {
  return {
    id: "fictional-actor",
    email: null,
    phone: null,
    role: "authenticated",
    app_metadata,
    user_metadata,
  };
}
beforeEach(() => {
  actor = user({ role: "super_admin" });
  requiresMfa = false;
  response = { data: emptyQueueSnapshot(), error: null };
  rejects = false;
  reads.length = 0;
  authOptions.length = 0;
});

function expectReadError(result: { error?: string; data?: unknown }) {
  expect(result.error).toBeString();
  expect(result.error).not.toContain(privateError.message);
  expect(result).not.toHaveProperty("data");
}

describe("statistics retain fresh super-admin authorization", () => {
  const cases = [
    ["anonymous", null],
    ["volunteer", user({ role: "member" })],
    ["trusted member", user({ role: "trusted_member" })],
    ["organization staff", user({ role: "staff" })],
    ["organization admin", user({ role: "admin" })],
    [
      "forged editable metadata",
      user({}, { role: "super_admin", is_super_admin: true }),
    ],
    ["string privilege flag", user({ is_super_admin: "true" })],
    ["demoted actor", user({ role: "member" }, { is_super_admin: true })],
  ] as const;
  for (const [label, value] of cases) {
    test(`${label} cannot query either statistics reader`, async () => {
      actor = value;
      for (const method of methods) {
        const result = await method();
        expect(result.error).toContain("Unauthorized");
        expect(result).not.toHaveProperty("data");
      }
      expect(reads).toEqual([]);
      expect(authOptions).toEqual([
        { sensitive: true, checkMfa: true },
        { sensitive: true, checkMfa: true },
      ]);
    });
  }
  test("the existing server-managed boolean privilege also permits a real empty read", async () => {
    actor = user({ is_super_admin: true });
    const result = await getModerationStats();
    expect(result.error).toBeUndefined();
    expect(result.data?.total).toBe(0);
    expect(reads).toEqual([
      {
        name: "get_admin_queue_snapshot",
        args: { p_actor_id: "fictional-actor" },
      },
    ]);
  });
  test("a real super-admin still requiring MFA cannot query either reader", async () => {
    requiresMfa = true;
    for (const method of methods) {
      expect((await method()).error).toContain("Unauthorized");
    }
    expect(reads).toEqual([]);
    expect(authOptions).toEqual([
      { sensitive: true, checkMfa: true },
      { sensitive: true, checkMfa: true },
    ]);
  });
});

describe("one consistent queue snapshot", () => {
  for (const bad of [
    -1,
    1.2,
    null,
    undefined,
    NaN,
    "0",
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    test("rejects invalid count " + String(bad), async () => {
      const snapshot = emptyQueueSnapshot();
      response.data = {
        ...snapshot,
        reports: { ...snapshot.reports, pending: bad },
      };
      for (const method of methods) expectReadError(await method());
    });
  }
  for (const code of [
    "42501",
    "42P01",
    "42703",
    "PGRST205",
    "57014",
    "XX000",
  ]) {
    test(
      code + " cannot turn a failed read into a successful empty result",
      async () => {
        response.error = { ...privateError, code };
        for (const method of methods) expectReadError(await method());
        expect(reads).toHaveLength(2);
      },
    );
  }
  test("a missing or partial snapshot never supplies placeholder zeroes", async () => {
    for (const bad of [
      null,
      [],
      {},
      { reports: emptyQueueSnapshot().reports },
      { ...emptyQueueSnapshot(), feedbackCount: undefined },
    ]) {
      response.data = bad;
      for (const method of methods) expectReadError(await method());
    }
  });
  test("rejects truncated previews, inconsistent totals and private fields", async () => {
    const snapshot = emptyQueueSnapshot();
    const row = {
      id: "fe990000-0000-4000-8000-000000000001",
      reason: "Synthetic",
      status: "pending",
      priority: "high",
      created_at: null,
    };
    const valid = {
      ...snapshot,
      reports: {
        ...snapshot.reports,
        total: 1,
        pending: 1,
        highPriority: 1,
        openHighPriority: 1,
      },
      moderation: {
        ...snapshot.moderation,
        total: 1,
        pending: 1,
        pendingReports: 1,
      },
      reportPreview: [row],
    };
    for (const bad of [
      { ...valid, reportPreview: [] },
      { ...valid, reportPreview: [{ ...row, email: "private@example.test" }] },
      { ...valid, moderation: snapshot.moderation },
      { ...valid, flaggedContent: [{}] },
      { ...valid, reportPreview: Array(5).fill(row) },
      { ...valid, reportPreview: [{ ...row, created_at: "bad" }] },
    ]) {
      response.data = bad;
      expectReadError(await getModerationStats());
    }
    response.data = valid;
    expect((await getModerationStats()).data?.pendingFlags).toBe(0);
    expect((await getContentReportsStats()).data).toEqual({
      total: 1,
      pending: 1,
      highPriority: 1,
      recentWeek: 0,
      resolved: 0,
    });
  });
  test("an exception is sanitized without a legacy fallback", async () => {
    rejects = true;
    for (const method of methods) expectReadError(await method());
    expect(reads).toHaveLength(2);
  });
});

const member = "fe990000-0000-4000-8000-000000000003";
const baseRow = {
  id: member,
  created_at: null,
  content_type: "profile",
  content_id: member,
  content_details: null,
  creator_details: null,
};
describe("bounded moderation queue actions", () => {
  test("unauthorized and MFA-incomplete requests never read details or decide", async () => {
    for (const auth of [
      null,
      user({ role: "admin" }),
      user({ role: "super_admin" }),
    ]) {
      actor = auth;
      requiresMfa = auth?.app_metadata?.role === "super_admin";
      expectReadError(await getContentReports("pending"));
      expectReadError(await getFlaggedContent("pending"));
      expectReadError(await updateTrustedMemberStatus(member, true));
      expectReadError(await addTrustedMember(member, "", ""));
    }
    expect(reads).toEqual([]);
  });
  test("uses actor and exact filter, preserving the detached reporter label without the raw reference", async () => {
    response.data = {
      items: [
        {
          ...baseRow,
          status: "under_review",
          reason: "Synthetic",
          priority: null,
          description: "Example",
          reporter: null,
          reporter_reference: member,
          resolution_notes: null,
          ai_metadata: null,
        },
      ],
      hasMore: false,
    };
    const result = await getContentReports("under_review", 3);
    expect(reads).toEqual([
      {
        name: "get_admin_moderation_page",
        args: {
          p_actor_id: "fictional-actor",
          p_queue: "reports",
          p_status: "under_review",
          p_page: 3,
        },
      },
    ]);
    expect(result.data?.[0]?.reporter_label).toBe("Reporter FE990000");
    expect(result.data?.[0]).not.toHaveProperty("reporter_reference");
    expectReadError(await getContentReports("pending", 3));
  });
  test("a page with more records must contain a complete and distinct batch", async () => {
    const flag = {
      ...baseRow,
      status: "pending",
      flag_type: "fixture_flag",
      confidence_score: 0.9,
      flag_details: { shortSummary: "Example" },
      categories: null,
    };
    response.data = { items: [flag], hasMore: true };
    expectReadError(await getFlaggedContent("pending"));
    response.data = { items: [flag, flag], hasMore: false };
    expectReadError(await getFlaggedContent("pending"));
    response.data = { items: [flag], hasMore: false };
    const page = await getFlaggedContent("pending");
    expect(page.data?.[0]).toMatchObject({
      severity: "critical",
      reason: "Example",
    });
    expect(page.hasMore).toBe(false);
  });
  test("invalid pages are refused before a query", async () => {
    for (const page of [-1, 1.5, Infinity, 2 ** 31])
      expectReadError(await getContentReports("pending", page));
    expect(reads).toEqual([]);
  });
});

describe("trusted application decisions", () => {
  test("a manual grant ignores supplied identity and accepts only a confirmed insert", async () => {
    response.data = "added";
    expect(await addTrustedMember(member, "spoof@local.test", "Spoof")).toEqual(
      { success: true },
    );
    expect(reads).toEqual([
      {
        name: "grant_trusted_membership",
        args: { p_actor_id: "fictional-actor", p_user_id: member },
      },
    ]);
    response.data = "exists";
    expectReadError(await addTrustedMember(member, "", ""));
    rejects = true;
    expectReadError(await addTrustedMember(member, "", ""));
    expectReadError(await addTrustedMember("invalid", "", ""));
    expect(reads).toHaveLength(3);
  });
  test("only a confirmed decision succeeds and the current expectation travels with it", async () => {
    response.data = "updated";
    expect(await updateTrustedMemberStatus(member, false, true)).toEqual({
      success: true,
    });
    expect(reads).toEqual([
      {
        name: "decide_trusted_application",
        args: {
          p_actor_id: "fictional-actor",
          p_user_id: member,
          p_status: false,
          p_expected: true,
        },
      },
    ]);
    response.data = "unchanged";
    expect(await updateTrustedMemberStatus(member, false, true)).toEqual({
      success: true,
    });
  });
  test("errors, stale state and unconfirmed replies never report success", async () => {
    for (const reply of [
      { data: null, error: null },
      { data: "maybe", error: null },
      { data: "updated", error: privateError },
      { data: null, error: { code: "P0001" } },
    ]) {
      response = reply;
      expectReadError(await updateTrustedMemberStatus(member, true));
      expectReadError(await addTrustedMember(member, "", ""));
    }
    rejects = true;
    expectReadError(await updateTrustedMemberStatus(member, true));
  });
  test("untrusted input cannot become a status update", async () => {
    expectReadError(await updateTrustedMemberStatus("invalid", true));
    expectReadError(
      await updateTrustedMemberStatus(member, "true" as unknown as boolean),
    );
    expect(reads).toEqual([]);
  });
});
