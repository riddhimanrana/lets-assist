import { beforeEach, expect, mock, test } from "bun:test";

type Actor = { role: string; status: string };
type Target = {
  id: string;
  user_id: string;
  role: string;
  organization: { username: string };
};
const memberId = "target-membership";
let actor: Actor | null;
let target: Target;
let updated: { id: string; user_id: string; role: string } | null;
let reads = 0;
let writes = 0;
let counted: number | null;
let rpcError: { code: string } | null;
let filters: Record<string, unknown>;
const paths: string[] = [];
const removals: unknown[] = [];
const client = {
  from: (table: string) => {
    if (table !== "organization_members") throw Error("Unexpected table.");
    let columns = "";
    const scope: Record<string, unknown> = {};
    const query = {
      select: (fields: string) => {
        columns = fields;
        return query;
      },
      eq: (key: string, value: string) => {
        scope[key] = value;
        return query;
      },
      neq: async (key: string, value: string) => {
        expect(key).toBe("id");
        expect(value).toBe(memberId);
        expect(scope).toEqual({
          organization_id: "org-a",
          role: "admin",
          status: "active",
        });
        return { count: counted, error: null };
      },
      update: () => {
        writes++;
        return query;
      },
      single: async () => {
        reads++;
        expect(scope.organization_id).toBe("org-a");
        if (columns === "role, status") {
          expect(scope.user_id).toBe("actor");
          return { data: actor, error: null };
        }
        if (scope.id) expect(scope.id).toBe(memberId);
        else expect(scope.user_id).toBe("actor");
        return { data: target, error: null };
      },
      maybeSingle: async () => {
        filters = scope;
        return { data: updated, error: null };
      },
    };
    return query;
  },
};
mock.module("server-only", () => ({}));
let needsChallenge = false;
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({
    requiresMfa: needsChallenge,
    user: { id: "actor" },
    error: null,
  }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => client,
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    rpc: async (name: string, params: unknown) => {
      if (name !== "remove_organization_member_with_autojoin_suppression")
        throw Error("Unexpected write");
      removals.push(params);
      return { data: !rpcError, error: rpcError };
    },
  }),
}));
mock.module("next/cache", () => ({
  revalidatePath: (path: string) => paths.push(path),
}));
mock.module("@/lib/safe-console", () => ({ safeConsole: { error: () => {} } }));
const { updateMemberRole, removeMember } = await import("./actions");
const { leaveOrganization } = await import("../actions");
beforeEach(() => {
  needsChallenge = false;
  actor = { role: "admin", status: "active" };
  target = {
    id: memberId,
    user_id: "target",
    role: "member",
    organization: { username: "our-club" },
  };
  updated = { id: memberId, user_id: "target", role: "staff" };
  filters = {};
  reads = 0;
  writes = 0;
  counted = 1;
  rpcError = null;
  paths.length = 0;
  removals.length = 0;
});
for (const [role, status] of [
  ["admin", "inactive"],
  ["staff", "removed"],
  ["member", "active"],
]) {
  test(status + " " + role + " cannot change another member", async () => {
    actor = { role, status };
    expect(await updateMemberRole("org-a", memberId, "staff")).toHaveProperty(
      "error",
    );
    expect(await removeMember("org-a", memberId)).toHaveProperty("error");
    expect(writes).toBe(0);
    expect(removals).toEqual([]);
  });
}
test("invalid role is refused before reads", async () => {
  expect(await updateMemberRole("org-a", memberId, "owner")).toHaveProperty(
    "error",
  );
  expect(reads).toBe(0);
});
test("RLS refusal or a mismatched update receipt cannot report success", async () => {
  for (const response of [
    null,
    { ...updated!, id: "mismatch" },
    { ...updated!, role: "admin" },
    { ...updated!, user_id: "different" },
  ]) {
    updated = response;
    expect(await updateMemberRole("org-a", memberId, "staff")).toHaveProperty(
      "error",
    );
  }
  expect(paths).toEqual([]);
});
test("a role update is scoped to the reviewed identity and role and refreshes both organization routes", async () => {
  expect(await updateMemberRole("org-a", memberId, "staff")).toEqual({
    success: true,
  });
  expect(filters).toEqual({
    id: memberId,
    user_id: "target",
    role: "member",
    organization_id: "org-a",
  });
  expect(paths).toEqual([
    "/organization",
    "/organization/org-a",
    "/organization/our-club",
  ]);
  target.role = "staff";
  expect(await updateMemberRole("org-a", memberId, "staff")).toEqual({
    success: true,
  });
  expect(writes).toBe(1);
});
test("staff can promote members but cannot grant admin or manage peers", async () => {
  actor = { role: "staff", status: "active" };
  expect(await updateMemberRole("org-a", memberId, "admin")).toHaveProperty(
    "error",
  );
  expect(await updateMemberRole("org-a", memberId, "staff")).toEqual({
    success: true,
  });
  target.role = "staff";
  expect(await updateMemberRole("org-a", memberId, "member")).toHaveProperty(
    "error",
  );
  expect(await removeMember("org-a", memberId)).toHaveProperty("error");
  expect(removals).toEqual([]);
  expect(writes).toBe(1);
});
test("final admin and uncertain counts block demotion, removal and departure before a write", async () => {
  target.role = "admin";
  for (const count of [0, null]) {
    counted = count;
    target.user_id = "target";
    expect(await updateMemberRole("org-a", memberId, "staff")).toHaveProperty(
      "error",
    );
    expect(await removeMember("org-a", memberId)).toHaveProperty("error");
    target.user_id = "actor";
    expect(await leaveOrganization("org-a")).toHaveProperty("error");
  }
  expect(writes).toBe(0);
  expect(removals).toEqual([]);
  expect(paths).toEqual([]);
});
test("a removal race returns actionable errors without announcing success or retrying", async () => {
  for (const [code, message] of [
    ["23514", "active admin"],
    ["42501", "permission"],
    ["55P03", "Refresh"],
  ]) {
    rpcError = { code };
    expect((await removeMember("org-a", memberId)).error).toContain(message);
  }
  expect(removals).toHaveLength(3);
  expect(paths).toEqual([]);
});
test("self departure and manager removal record exactly the scoped actor", async () => {
  expect(await removeMember("org-a", memberId)).toEqual({ success: true });
  target.user_id = "actor";
  actor = { role: "member", status: "active" };
  expect(await leaveOrganization("org-a")).toEqual({ success: true });
  const params = {
    p_organization_id: "org-a",
    p_membership_id: memberId,
    p_removed_by: "actor",
  };
  expect(removals).toEqual([params, params]);
});

test("a pending MFA challenge prevents role changes and removals before any roster read", async () => {
  needsChallenge = true;
  expect(await updateMemberRole("org-a", memberId, "staff")).toHaveProperty(
    "error",
  );
  expect(await removeMember("org-a", memberId)).toHaveProperty("error");
  expect(await leaveOrganization("org-a")).toHaveProperty("error");
  expect(reads).toBe(0);
  expect(writes).toBe(0);
  expect(removals).toEqual([]);
});
