import { beforeEach, expect, mock, test } from "bun:test";

const id = "d1a11901-0000-4000-8000-000000000001";
const other = "d1a11901-0000-4000-8000-000000000002";
let recipients: unknown = [id];
let fail = false;
let existing: Record<string, unknown> | null = null;
const calls: (string | null)[] = [];
const writes: Record<string, unknown>[] = [];
mock.module("@/lib/logger", () => ({
  logWarn: () => undefined,
  logError: () => undefined,
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    rpc: async (
      name: string,
      { p_recipient_id }: { p_recipient_id: string | null },
    ) => {
      expect(name).toBe("admin_queue_notification_recipients");
      calls.push(p_recipient_id);
      return { data: recipients, error: fail ? { code: "08006" } : null };
    },
    from: (table: string) => {
      expect(table).toBe("notifications");
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        gte: () => q,
        limit: () => q,
        maybeSingle: async () => ({ data: existing, error: null }),
        insert: async (row: Record<string, unknown>) => {
          writes.push(row);
          return { error: null };
        },
        update: (row: Record<string, unknown>) => {
          writes.push(row);
          return q;
        },
      };
      return q;
    },
  }),
}));
const { notifyAdminsBatched, notifyAdminUserBatched } =
  await import("./admin-notifications");
const request = {
  type: "trusted_member_application" as const,
  applicantName: "Local candidate",
  applicationId: "application-id",
  applicantEmail: "contact@local.test",
};
beforeEach(() => {
  fail = false;
  existing = null;
  recipients = [id];
  calls.length = 0;
  writes.length = 0;
});
test("revalidate every audience, collapse duplicates and keep applicant data out of the inbox", async () => {
  recipients = [id, id];
  await notifyAdminsBatched(request);
  recipients = [other];
  await notifyAdminsBatched(request);
  expect(calls).toEqual([null, null]);
  expect(writes.map((row) => row.user_id)).toEqual([id, other]);
  expect(writes[0]).toMatchObject({
    action_url: "/admin/trusted-members",
    data: { batchKey: request.type, count: 1 },
  });
  for (const field of [
    request.applicantName,
    request.applicantEmail,
    request.applicationId,
  ])
    expect(JSON.stringify(writes)).not.toContain(field);
});
test("updating a previous application batch discards its personally identifying samples", async () => {
  existing = {
    id: "fixture",
    severity: "info",
    created_at: "2026-01-01",
    data: {
      items: [request.applicantEmail],
      latest: request.applicantName,
      lastEvent: request,
      count: 2,
    },
  };
  await notifyAdminsBatched(request);
  expect(writes[0]).toMatchObject({
    data: { count: 3, lastEvent: { type: request.type } },
  });
  for (const field of [
    request.applicantName,
    request.applicantEmail,
    request.applicationId,
  ])
    expect(JSON.stringify(writes)).not.toContain(field);
});
test("targeted notices refuse a different recipient and no stale recipients survive a failed read", async () => {
  await notifyAdminUserBatched(other, request);
  recipients = [null];
  await notifyAdminsBatched(request);
  recipients = [id];
  fail = true;
  await notifyAdminUserBatched(id, request);
  await notifyAdminsBatched(request);
  expect(calls).toEqual([other, null, id, null]);
  expect(writes).toEqual([]);
});
test("moderation alerts navigate directly to the matching authorized queue", async () => {
  await notifyAdminUserBatched(id, {
    type: "content_report",
    reportId: "report",
    reason: "spam",
    contentType: "project",
    priority: "high",
  });
  await notifyAdminUserBatched(id, {
    type: "flagged_content",
    contentId: "project",
    contentType: "project",
    flagType: "spam",
  });
  expect(writes.map((row) => row.action_url)).toEqual([
    "/admin/moderation",
    "/admin/moderation?queue=flagged",
  ]);
});
