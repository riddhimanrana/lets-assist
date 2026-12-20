import { beforeEach, expect, mock, test } from "bun:test";

let role = "admin";
let activeOthers: number | null = 0;
let readFailure = false;
const filters: Record<string, unknown> = {};
const remove = mock(async (_rpc: string, _values: unknown) => ({
  data: true,
  error: null,
}));

mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({ rpc: remove }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from(table: string) {
      expect(table).toBe("organization_members");
      const query = {
        select: () => query,
        eq(key: string, value: unknown) {
          filters[key] = value;
          return query;
        },
        single: async () => ({
          data: { role, id: "membership", organization: { username: "grove" } },
          error: null,
        }),
        neq(key: string, value: unknown) {
          expect([key, value]).toEqual(["user_id", "me"]);
          expect(filters).toMatchObject({
            organization_id: "school",
            role: "admin",
            status: "active",
          });
          return {
            count: activeOthers,
            error: readFailure ? { message: "read failed" } : null,
          };
        },
      };
      return query;
    },
  }),
}));
mock.module("next/cache", () => ({ revalidatePath() {} }));
const { leaveOrganization } = await import("./actions");

beforeEach(() => {
  remove.mockClear();
  for (const key of Object.keys(filters)) delete filters[key];
  activeOthers = 0;
  role = "admin";
  readFailure = false;
});

test("an inactive backup or unknown count cannot leave the organization without an active admin", async () => {
  expect((await leaveOrganization("school")).error).toContain(
    "only active admin",
  );
  activeOthers = null;
  expect((await leaveOrganization("school")).error).toContain("verify");
  activeOthers = 1;
  readFailure = true;
  expect((await leaveOrganization("school")).error).toContain("verify");
  expect(remove).not.toHaveBeenCalled();
});

test("another active admin allows leaving through the suppression transaction", async () => {
  activeOthers = 1;
  expect(await leaveOrganization("school")).toEqual({ success: true });
  expect(remove).toHaveBeenCalledWith(
    "remove_organization_member_with_autojoin_suppression",
    {
      p_membership_id: "membership",
      p_organization_id: "school",
      p_removed_by: "me",
    },
  );
});

test("an ordinary member can leave without an admin count", async () => {
  role = "member";
  activeOthers = null;
  expect(await leaveOrganization("school")).toEqual({ success: true });
  expect(filters).not.toHaveProperty("role");
});
