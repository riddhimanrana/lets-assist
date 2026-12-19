import { beforeEach, expect, mock, test } from "bun:test";
const id = "11111111-1111-4111-8111-111111111111";
const base = {
  id,
  creator_id: "owner",
  organization_id: "club",
  status: "upcoming",
  verification_method: "qr-code",
  session_id: "current",
  can_be_managed_by_staff: false,
};
let project: typeof base;
let actor: string | null;
let membership: { role: string; status: string | null } | null;
let membershipError = false;
let signed: string[] = [];
let reads: string[] = [];

mock.module("server-only", () => ({}));
mock.module("@/lib/attendance/challenge", () => ({
  createAttendanceQrChallenge: (input: { scheduleId: string }) => {
    signed.push(input.scheduleId);
    return { token: "fixture-" + input.scheduleId };
  },
}));
mock.module("@/lib/attendance/schedule", () => ({
  listAttendanceSessions: () =>
    ["oneTime", "later", "__proto__"].map((scheduleId) => ({
      scheduleId,
      startsAt: 1,
      endsAt: 2,
    })),
  getQrAvailability: ({ scheduleId }: { scheduleId: string }) =>
    scheduleId === "later" ? "preview" : "scannable",
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async (options: { sensitive: boolean }) => ({
    user: actor && options.sensitive ? { id: actor } : null,
    error: null,
  }),
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from: (table: string) => {
      const filters = new Map<string, string>();
      const request = {
        select: (columns: string) => {
          reads.push(columns);
          return request;
        },
        eq: (field: string, value: string) => {
          filters.set(field, value);
          return request;
        },
        maybeSingle: async () => {
          if (table === "projects" && filters.get("id") === id)
            return { data: project, error: null };
          if (
            table === "organization_members" &&
            filters.get("organization_id") === "club" &&
            filters.get("user_id") === actor
          )
            return { data: membership, error: membershipError ? {} : null };
          throw Error("Wrong access scope");
        },
      };
      return request;
    },
  }),
}));
const { createProjectAttendanceQrChallenges: issue } =
  await import("./qr-actions");
beforeEach(() => {
  project = { ...base };
  membership = null;
  actor = "other";
  reads = [];
  signed = [];
  membershipError = false;
});

test("refuses invalid, missing and mismatched actors and projects before issuance", async () => {
  expect((await issue("invalid")).success).toBe(false);
  actor = null;
  expect((await issue(id)).success).toBe(false);
  expect(reads).toEqual([]);
  actor = "owner";
  project.id = "different";
  expect((await issue(id)).success).toBe(false);
  expect(signed).toEqual([]);
});

test("stale roles, failed reads and undelegated staff never get an attendance challenge", async () => {
  for (const role of ["admin", "staff"]) {
    for (const status of [null, "inactive", "invited"]) {
      membership = { role, status };
      expect((await issue(id)).success).toBe(false);
    }
  }
  membership = { role: "staff", status: "active" };
  expect((await issue(id)).success).toBe(false);
  membership = { role: "admin", status: "active" };
  membershipError = true;
  expect((await issue(id)).success).toBe(false);
  expect(signed).toEqual([]);
});
test("owners, active admins and delegated staff can issue for current shifts only", async () => {
  for (const role of ["owner", "admin", "staff"]) {
    signed = [];
    actor = role;
    membership = { role, status: "active" };
    project.can_be_managed_by_staff = role === "staff";
    const result = await issue(id);
    expect(result.success).toBe(true);
    if (!result.success) throw Error(result.error);
    expect(signed).toEqual(["oneTime", "__proto__"]);
    expect(Object.keys(result.challenges)).toEqual(signed);
    expect(result.challenges.oneTime).toBe("fixture-oneTime");
  }
  expect(reads).not.toContain("*");
});
test("does not issue for a cancelled project or a different verification method", async () => {
  actor = "owner";
  project.status = "cancelled";
  expect((await issue(id)).success).toBe(false);
  project.status = "upcoming";
  project.verification_method = "manual";
  expect((await issue(id)).success).toBe(false);
  expect(signed).toEqual([]);
});
