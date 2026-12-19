import { afterAll, beforeEach, expect, mock, test } from "bun:test";

const accountId = "11310000-0000-4000-8000-000000000001";
const organizationId = "11310000-0000-4000-8000-000000000002";
const membershipId = "11310000-0000-4000-8000-000000000003";
const other = "11310000-0000-4000-8000-000000000004";
const intent = { accountId, organizationId, membershipId, listed: true };
const row = () => ({
  id: membershipId,
  user_id: accountId,
  organization_id: organizationId,
  status: "active",
  is_visible: true as boolean | null,
  public_listing_enabled: false,
});
let member: ReturnType<typeof row>;
let actor: string | null;
let open: boolean;
let fail: string;
let writes: number;
const paths: string[] = [];
mock.module("server-only", () => ({}));
mock.module("next/cache", () => ({
  revalidatePath: (path: string) => paths.push(path),
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async ({ sensitive }: { sensitive: boolean }) => {
    expect(sensitive).toBe(true);
    return { user: actor ? { id: actor } : null, error: null };
  },
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from(table: string) {
      const profile = table === "profiles";
      if (!profile) expect(table).toBe("organization_public_read_model");
      const q = {
        select: () => q,
        eq: (field: string, id: string) => {
          expect(field).toBe("id");
          if (profile) expect(id).toBe(accountId);
          return q;
        },
        maybeSingle: async () => ({
          data: profile
            ? { username: "river" }
            : {
                id: organizationId,
                username: "club",
                show_members_publicly: open,
              },
          error: fail === table ? new Error("sensitive database error") : null,
        }),
      };
      return q;
    },
  }),
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from(table: string) {
      expect(table).toBe("organization_members");
      let match = true;
      let listed = false;
      const q = {
        update: (patch: { public_listing_enabled: boolean }) => {
          expect(Object.keys(patch)).toEqual(["public_listing_enabled"]);
          listed = patch.public_listing_enabled;
          return q;
        },
        eq: (field: keyof typeof member, value: string) => {
          match = match && member[field] === value;
          return q;
        },
        or: (condition: string) => {
          expect(condition).toBe("is_visible.is.null,is_visible.eq.true");
          match = match && member.is_visible !== false;
          return q;
        },
        select: () => q,
        maybeSingle: async () => {
          if (!match) return { data: null, error: null };
          member.public_listing_enabled = listed;
          writes++;
          if (fail === "ack") throw new Error("sensitive response");
          return {
            data: { id: membershipId, public_listing_enabled: listed },
            error: null,
          };
        },
      };
      return q;
    },
  }),
}));
const { setMembershipListing: save } = await import("./listing-action");
beforeEach(() => {
  actor = accountId;
  member = row();
  writes = 0;
  open = true;
  fail = "";
  paths.length = 0;
});
afterAll(() => mock.restore());
test("only the current user's exact active membership is editable, even after removal and rejoin", async () => {
  for (const patch of [
    { accountId: other },
    { organizationId: other },
    { membershipId: other },
    { listed: "true" },
    { role: "admin" },
  ]) {
    expect(await save({ ...intent, ...patch } as typeof intent)).toHaveProperty(
      "error",
    );
  }
  for (const change of [
    { user_id: other },
    { organization_id: other },
    { id: other },
    { is_visible: false },
    { status: "inactive" },
    { status: "pending" },
  ]) {
    member = { ...row(), ...change };
    expect(await save(intent)).toHaveProperty("error");
  }
  member = row();
  actor = null;
  expect(await save(intent)).toHaveProperty("error");
  expect(writes).toBe(0);
  expect(paths).toEqual([]);
});
test("withdrawing a listing works while closed, but turning one on requires an open directory", async () => {
  open = false;
  member.public_listing_enabled = true;
  expect(await save({ ...intent, listed: false })).toEqual({
    success: true,
    listed: false,
  });
  expect(await save(intent)).toHaveProperty("error");
  expect(member).toEqual(row());
  expect(writes).toBe(1);
  expect(paths).toContain("/profile/river");
  expect(paths).toContain("/organization/club");
});
test("an uncertain response is not a success and a repeated choice preserves access", async () => {
  member.is_visible = null;
  fail = "ack";
  const result = await save(intent);
  expect(result).toHaveProperty("error");
  expect(JSON.stringify(result)).not.toContain("sensitive");
  expect(paths).toEqual([]);
  fail = "";
  expect(await save(intent)).toEqual({ success: true, listed: true });
  expect(member).toEqual({
    ...row(),
    is_visible: null,
    public_listing_enabled: true,
  });
});
test("failed directory or profile reads cannot enable a listing", async () => {
  for (fail of ["profiles", "organization_public_read_model"]) {
    expect(await save(intent)).toHaveProperty("error");
  }
  expect(writes).toBe(0);
});
