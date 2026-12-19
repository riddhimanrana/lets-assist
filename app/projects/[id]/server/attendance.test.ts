import { beforeEach, expect, mock, test } from "bun:test";

const signupId = "980b9acb-e23a-4eb5-9c5a-04735fc40fb2";
const actor = "manager";
const recordedAt = "2026-07-14T10:04:24.001971+00:00";
let session: {
  user: { id: string } | null;
  error?: object;
  requiresMfa?: boolean;
};
let role: { role: string; status: string } | null;
let delegated: boolean;
let receipt: unknown;
let rpcError: { code: string } | null;
let readError: string | null;
let paths: string[], reads: string[], writes: unknown[];
let authOptions: unknown;

function client(admin: boolean) {
  return {
    from(table: string) {
      const filters = new Map<string, string>();
      const query = {
        select() {
          return query;
        },
        eq(key: string, value: string) {
          filters.set(key, value);
          return query;
        },
        async maybeSingle() {
          reads.push(table);
          if (readError === table)
            return { data: null, error: { message: "source unavailable" } };
          if (
            admin &&
            table === "project_signups" &&
            filters.get("id") === signupId
          )
            return {
              data: { id: signupId, project_id: "project" },
              error: null,
            };
          if (admin && table === "projects" && filters.get("id") === "project")
            return {
              data: {
                creator_id: "owner",
                organization_id: "club",
                can_be_managed_by_staff: delegated,
              },
              error: null,
            };
          if (
            !admin &&
            table === "organization_members" &&
            filters.get("user_id") === actor &&
            filters.get("organization_id") === "club"
          )
            return { data: role, error: null };
          throw Error("Unexpected query");
        },
      };
      return query;
    },
    async rpc(name: string, args: unknown) {
      writes.push({ name, args, admin });
      if (receipt instanceof Error) throw receipt;
      return { data: receipt, error: rpcError };
    },
  };
}

mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => client(true),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => client(false),
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async (options: unknown) => {
    authOptions = options;
    return session;
  },
}));
mock.module("next/cache", () => ({
  revalidatePath: (path: string) => paths.push(path),
}));
const { checkInParticipant, checkOutParticipant } =
  await import("./attendance");

beforeEach(() => {
  session = { user: { id: actor } };
  role = { role: "admin", status: "active" };
  delegated = false;
  receipt = { outcome: "recorded", signupId, recordedAt, action: "check_in" };
  rpcError = null;
  readError = null;
  paths = [];
  reads = [];
  writes = [];
});

test("rejects malformed signup ids, signed-out, unverified and failed sessions before reading any roster", async () => {
  expect((await checkInParticipant("not a uuid")).success).toBe(false);
  for (session of [
    { user: null },
    { user: { id: actor }, requiresMfa: true },
    { user: { id: actor }, error: {} },
  ]) {
    expect((await checkOutParticipant(signupId)).success).toBe(false);
  }
  expect(authOptions).toEqual({
    sensitive: true,
    checkMfa: true,
    requireRegistered: true,
  });
  expect(reads).toEqual([]);
  expect(writes).toEqual([]);
});
test("never records attendance without a valid signup, project and current management rights", async () => {
  for (readError of ["project_signups", "projects", "organization_members"]) {
    expect((await checkOutParticipant(signupId)).success).toBe(false);
  }
  readError = null;
  for (role of [
    null,
    { role: "staff", status: "active" },
    { role: "admin", status: "invited" },
    { role: "member", status: "active" },
  ]) {
    expect((await checkInParticipant(signupId)).success).toBe(false);
  }
  expect(writes).toEqual([]);
  expect(paths).toEqual([]);
});

test("admin check-in passes only server-derived authority and uses the saved instant", async () => {
  expect(await checkInParticipant(signupId)).toEqual({
    success: true,
    checkInTime: recordedAt,
    alreadyRecorded: false,
  });
  expect(writes).toEqual([
    {
      name: "record_organizer_attendance",
      admin: true,
      args: {
        p_actor_id: actor,
        p_project_id: "project",
        p_signup_id: signupId,
        p_action: "check_in",
      },
    },
  ]);
  expect(paths).toContain("/projects/project/attendance");
  expect(paths).toContain("/projects/project/hours");
});

test("delegated staff and creators recover the first checkout receipt on replay", async () => {
  delegated = true;
  role = { role: "staff", status: "active" };
  receipt = {
    outcome: "already_recorded",
    signupId,
    recordedAt,
    action: "check_out",
  };
  for (const id of [actor, "owner"]) {
    session = { user: { id } };
    expect(await checkOutParticipant(signupId)).toEqual({
      success: true,
      checkOutTime: recordedAt,
      alreadyRecorded: true,
    });
    expect(writes.at(-1)).toMatchObject({
      args: { p_actor_id: id, p_action: "check_out" },
    });
  }
});

test("revoked authority, partial or mismatched receipts and lost responses never imply a saved time", async () => {
  rpcError = { code: "42501" };
  expect((await checkInParticipant(signupId)).success).toBe(false);
  rpcError = null;
  const ok = { outcome: "recorded", signupId, recordedAt, action: "check_out" };
  for (receipt of [
    null,
    {},
    new Error("network"),
    { ...ok, signupId: "9e99969b-19cb-4a7f-88a9-e6de330ac98c" },
    { ...ok, action: "check_in" },
    { ...ok, recordedAt: "invalid" },
    { ...ok, outcome: "unknown" },
  ]) {
    const result = await checkOutParticipant(signupId);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toContain("Refresh");
  }
  expect(paths).toEqual([]);
});

test("organizers get a next step for each refused change", async () => {
  for (const [outcome, reason] of Object.entries({
    project_closed: "manual",
    not_approved: "approval",
    outside_window: "shift",
    missing_check_in: "check-in",
    review: "correction",
  })) {
    receipt = { outcome };
    expect(await checkInParticipant(signupId)).toEqual({
      success: false,
      error: expect.stringContaining(reason),
    });
  }
  expect(paths).toEqual([]);
});
