import { beforeEach, describe, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));
mock.module("next/cache", () => ({ revalidatePath: () => {} }));
mock.module("@/lib/plugins/platform-registry", () => ({
  hasProjectHook: () => false,
  getPlatformPlugin: () => undefined,
}));
mock.module("@/lib/plugins/lifecycle", () => ({
  runProjectCreate: async () => {},
  runProjectClone: async () => {},
}));
mock.module("@/lib/plugins/resolve-org-plugins", () => ({
  resolveOrganizationPlugins: async () => [],
}));
mock.module("@/lib/security/html.server", () => ({
  sanitizeRichTextHtml: (value: string) => value,
}));

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const SIGNUP_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "22222222-2222-4222-8222-222222222222";

let rpcResult: { data: unknown; error: unknown };
let projectStatus = "upcoming";
const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
const directProjectUpdates: unknown[] = [];
const calendarRemovals: string[] = [];
const workerKicks: string[] = [];

globalThis.fetch = (async (input: string | URL | Request) => {
  workerKicks.push(String(input));
  return new Response(null, { status: 202 });
}) as typeof fetch;

mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: { id: USER_ID }, error: null }),
}));

mock.module("./access", () => ({
  getProject: async () => ({
    project: {
      id: PROJECT_ID,
      creator_id: USER_ID,
      organization_id: null,
      organization: null,
      status: projectStatus,
      title: "Cancellation RPC fixture",
    },
    error: null,
  }),
}));
mock.module("./access-helpers", () => ({
  canUserManageProject: async () => true,
}));

mock.module("@/utils/calendar-helpers", () => ({
  removeCalendarEventForSignup: async (signupId: string) => {
    calendarRemovals.push(signupId);
  },
  removeCalendarEventForProject: async (projectId: string) => {
    calendarRemovals.push(projectId);
  },
}));

function unusedBuilder(table?: string) {
  let operation: "select" | "update" = "select";
  const builder = {
    select: () => builder,
    eq: () => builder,
    maybeSingle: async () => ({
      data:
        operation === "select"
          ? table === "project_signups"
            ? { id: SIGNUP_ID, project_id: PROJECT_ID }
            : {
                id: PROJECT_ID,
                creator_id: USER_ID,
                organization_id: null,
                organization: null,
                status: projectStatus,
                title: "Cancellation RPC fixture",
              }
          : { id: PROJECT_ID },
      error: null,
    }),
    update: (value: unknown) => {
      operation = "update";
      directProjectUpdates.push(value);
      return builder;
    },
  };
  return builder;
}

mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return rpcResult;
    },
    from: (table: string) => unusedBuilder(table),
  }),
}));

mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({ from: () => unusedBuilder() }),
}));

const { updateProjectStatus } = await import("./lifecycle");
const { rejectSignup } = await import("./cancellation");

beforeEach(() => {
  rpcCalls.length = 0;
  directProjectUpdates.length = 0;
  calendarRemovals.length = 0;
  workerKicks.length = 0;
  projectStatus = "upcoming";
  rpcResult = {
    data: { outcome: "cancelled", jobStatus: "pending", accepted: true },
    error: null,
  };
  process.env.PROJECT_CANCELLATION_WORKER_ENABLED = "false";
  delete process.env.NEXT_PUBLIC_SITE_URL;
  delete process.env.PROJECT_CANCELLATION_WORKER_SECRET_TOKEN;
});

describe("updateProjectStatus cancellation boundary", () => {
  test("uses one authenticated transactional RPC and no split writes", async () => {
    const result = await updateProjectStatus(
      PROJECT_ID,
      "cancelled",
      "Storm warning",
    );

    expect(result).toMatchObject({
      success: true,
      cancellationNotifications: { enqueued: true },
    });
    expect(rpcCalls).toEqual([
      {
        name: "cancel_project_transactional",
        args: {
          p_project_id: PROJECT_ID,
          p_cancellation_reason: "Storm warning",
        },
      },
    ]);
    expect(directProjectUpdates).toHaveLength(0);
    expect(calendarRemovals).toEqual([PROJECT_ID]);
  });

  test.each(["40001", "PT409"])(
    "RPC error %s cannot produce calendar or queue side effects",
    async (code) => {
      rpcResult = { data: null, error: { code } };
      const result = await updateProjectStatus(
        PROJECT_ID,
        "cancelled",
        "Storm",
      );
      expect(result).toEqual({ error: "Failed to cancel project" });
      expect(calendarRemovals).toHaveLength(0);
    },
  );

  test("an impossible success envelope is rejected", async () => {
    rpcResult = { data: { accepted: true }, error: null };
    const result = await updateProjectStatus(PROJECT_ID, "cancelled", "Storm");
    expect(result).toEqual({ error: "Failed to cancel project" });
    expect(calendarRemovals).toHaveLength(0);
  });

  test("an inconsistent RPC state combination is rejected", async () => {
    rpcResult = {
      data: { outcome: "cancelled", jobStatus: "completed", accepted: true },
      error: null,
    };
    const result = await updateProjectStatus(PROJECT_ID, "cancelled", "Storm");
    expect(result).toEqual({ error: "Failed to cancel project" });
    expect(calendarRemovals).toHaveLength(0);
  });

  test("idempotent repeat does not rerun cleanup or notification dispatch", async () => {
    projectStatus = "cancelled";
    rpcResult = {
      data: {
        outcome: "already_cancelled",
        jobStatus: "pending",
        accepted: true,
      },
      error: null,
    };
    process.env.PROJECT_CANCELLATION_WORKER_ENABLED = "true";
    process.env.NEXT_PUBLIC_SITE_URL = "https://example.invalid";
    process.env.PROJECT_CANCELLATION_WORKER_SECRET_TOKEN = "test-only-token";
    const result = await updateProjectStatus(PROJECT_ID, "cancelled", "Storm");
    expect(result).toMatchObject({ success: true });
    expect(calendarRemovals).toHaveLength(0);
    expect(workerKicks).toHaveLength(0);
    expect(result.cancellationNotifications?.triggerAttempted).toBe(false);
    expect(result.cancellationNotifications?.error).toBeUndefined();
  });

  test("legacy cancelled job reports review without revival", async () => {
    projectStatus = "cancelled";
    rpcResult = {
      data: {
        outcome: "already_cancelled_review_required",
        jobStatus: "needs_review",
        accepted: false,
      },
      error: null,
    };
    const result = await updateProjectStatus(PROJECT_ID, "cancelled", "Storm");
    expect(result).toMatchObject({
      success: true,
      cancellationNotifications: {
        enqueued: false,
        error: "Cancellation notifications require manual review.",
      },
    });
  });
});

for (const code of ["PT409", "40001"]) {
  test(`signup rejection retains its reload message for ${code}`, async () => {
    rpcResult = { data: null, error: { code } };
    expect(await rejectSignup(SIGNUP_ID)).toEqual({
      outcome: "rejected",
      error:
        "The signup changed while it was being rejected. Refresh the signups list and try again.",
    });
    expect(rpcCalls).toEqual([
      { name: "reject_project_signup", args: { p_signup_id: SIGNUP_ID } },
    ]);
    expect(calendarRemovals).toHaveLength(0);
    expect(workerKicks).toHaveLength(0);
  });
}
