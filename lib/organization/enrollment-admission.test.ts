import { afterEach, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));

const actor = {
  id: "f1741000-0000-4000-8000-000000000001",
  user_metadata: {
    pending_staff_token: "saved-token",
    pending_staff_org_username: "fixture",
  },
};
const effects = mock(() => {
  throw new Error("Unexpected enrollment operation");
});
const passwordSignIn = mock(async () => ({
  data: { session: {} },
  error: null,
}));
mock.module("@/lib/supabase/admin", () => ({ getAdminClient: effects }));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: actor }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: effects,
    rpc: effects,
    auth: { signInWithPassword: passwordSignIn },
  }),
}));
mock.module("next/cache", () => ({ revalidatePath: () => {} }));

const { ENROLLMENT_PAUSED_MESSAGE } = await import("./enrollment-admission");
const { GET: health } = await import("@/app/api/health/route");
const { login, applyPostLoginAffiliations } =
  await import("@/app/login/actions");
const { joinOrganization, leaveOrganization } =
  await import("@/app/organization/actions");
const { regenerateJoinCode, createOrganization } =
  await import("@/app/organization/create/actions");
const { deleteOrganization, generateStaffLink, revokeStaffLink } =
  await import("@/app/organization/[id]/settings/server/profile");
const { updateMemberRole, removeMember } =
  await import("@/app/organization/[id]/actions");
const { bulkInviteMembers, cancelInvitation, deleteInvitations } =
  await import("@/app/organization/[id]/admin/server/invitations");
const { acceptInvitation } =
  await import("@/app/organization/[id]/admin/server/acceptance");
const { POST: createImport } =
  await import("@/app/api/organization/import-jobs/route");
const { POST: processImport } =
  await import("@/app/api/organization/import-jobs/[jobId]/process/route");
const { deliverInvitation } = await import("./invitation-delivery");
const {
  deleteUserWithCleanup,
  resumeAccountDeletionOperation,
  accountDeletionFailureMessage,
} = await import("@/lib/supabase/delete-user-with-cleanup");

const initialEnv = {
  ORGANIZATION_ENROLLMENT_MODE: process.env.ORGANIZATION_ENROLLMENT_MODE,
  VERCEL_DEPLOYMENT_ID: process.env.VERCEL_DEPLOYMENT_ID,
  VERCEL_GIT_COMMIT_SHA: process.env.VERCEL_GIT_COMMIT_SHA,
  LETS_ASSIST_BUILD_SHA: process.env.LETS_ASSIST_BUILD_SHA,
};
afterEach(() => {
  for (const [key, value] of Object.entries(initialEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  expect(effects).not.toHaveBeenCalled();
});

test("the no-store health response identifies the deployment, source and effective release mode", async () => {
  process.env.VERCEL_DEPLOYMENT_ID = "dpl_fixture";
  process.env.VERCEL_GIT_COMMIT_SHA = "b".repeat(40);
  delete process.env.LETS_ASSIST_BUILD_SHA;
  delete process.env.ORGANIZATION_ENROLLMENT_MODE;
  expect(await (await health()).json()).toMatchObject({
    enrollmentMode: "open",
    source: "b".repeat(40),
  });
  process.env.LETS_ASSIST_BUILD_SHA = "a".repeat(40);
  for (const [setting, mode] of [
    ["open", "open"],
    ["paused", "paused"],
    ["", "paused"],
    ["misspelled", "paused"],
  ]) {
    process.env.ORGANIZATION_ENROLLMENT_MODE = setting;
    const response = await health();
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toMatchObject({
      status: "ok",
      deploymentId: "dpl_fixture",
      enrollmentMode: mode,
      source: "a".repeat(40),
    });
  }
});

test("password login completes and a saved staff invite is preserved while both affiliations are deferred", async () => {
  process.env.ORGANIZATION_ENROLLMENT_MODE = "paused";
  const form = new FormData();
  form.set("email", "member@example.test");
  form.set("password", "synthetic");
  expect(await login(form)).toMatchObject({ success: true });
  expect(passwordSignIn).toHaveBeenCalledTimes(1);
  expect(await applyPostLoginAffiliations()).toEqual({
    inviteOutcome: { status: "paused", orgUsername: "fixture" },
    domainOutcome: { status: "paused" },
  });
});

test("closed platform enrollment actions return their own response shapes before any database or storage operation", async () => {
  process.env.ORGANIZATION_ENROLLMENT_MODE = "paused";
  for (const result of await Promise.all([
    createOrganization({
      name: "Fixture",
      username: "fixture",
      description: "",
      website: "",
      type: "school",
      logoUrl: null,
      createdBy: actor.id,
    }),
    deleteOrganization("org"),
    joinOrganization("123456"),
    leaveOrganization("org"),
    regenerateJoinCode("org"),
    generateStaffLink("org"),
    revokeStaffLink("org"),
    updateMemberRole("org", "member", "staff"),
    removeMember("org", "member"),
    acceptInvitation(actor.id),
    cancelInvitation(actor.id),
    deleteInvitations({ organizationId: "org", invitationIds: [actor.id] }),
  ])) {
    expect(result.error).toBe(ENROLLMENT_PAUSED_MESSAGE);
  }
  const email = "member@example.test";
  expect(
    await bulkInviteMembers({
      organizationId: "org",
      emails: [email],
      role: "member",
    }),
  ).toEqual({
    total: 1,
    failed: 1,
    successful: 0,
    results: [{ email, success: false, error: ENROLLMENT_PAUSED_MESSAGE }],
  });
});

test("import admission holds new direct and queued uploads and saved batch resumes before parsing or writing", async () => {
  process.env.ORGANIZATION_ENROLLMENT_MODE = "paused";
  const request = () =>
    new Request("https://example.test/api/organization/import-jobs", {
      method: "POST",
    });
  for (const response of await Promise.all([
    createImport(request()),
    processImport(request(), {
      params: Promise.resolve({ jobId: "existing" }),
    }),
  ])) {
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      success: false,
      error: ENROLLMENT_PAUSED_MESSAGE,
    });
  }
});

test("a new send defers before its claim while a previous unconfirmed attempt keeps its reconciliation outcome", async () => {
  process.env.ORGANIZATION_ENROLLMENT_MODE = "paused";
  const delivery = {
    supabase: { from: effects } as never,
    invitationId: actor.id,
    email: {
      to: "member@example.test",
      subject: "Fixture",
      text: "Fixture",
      type: "transactional" as const,
    },
    dispatch: effects,
  };
  expect(await deliverInvitation(delivery)).toEqual({
    success: false,
    error: ENROLLMENT_PAUSED_MESSAGE,
  });
  expect(
    await deliverInvitation({
      ...delivery,
      previousAttempt: "2026-12-01T10:00:00Z",
    }),
  ).toEqual({
    success: false,
    error:
      "Invitation delivery is unconfirmed. Review the delivery record before resending.",
  });
});

test("self-removal, moderation removal and an external-phase retry defer before the first cleanup receipt", async () => {
  process.env.ORGANIZATION_ENROLLMENT_MODE = "paused";
  const client = { rpc: effects } as never;
  for (const mode of ["self_delete", "admin_blacklist"] as const) {
    const report = await deleteUserWithCleanup(client, actor.id, { mode });
    expect(report.phase).toBe("blocked");
    expect(accountDeletionFailureMessage(report)).toBe(
      ENROLLMENT_PAUSED_MESSAGE,
    );
  }
  await expect(
    resumeAccountDeletionOperation(client, actor.id),
  ).rejects.toThrow(ENROLLMENT_PAUSED_MESSAGE);
});
