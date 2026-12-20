import { beforeEach, expect, mock, test } from "bun:test";

type Row = {
  id: string;
  organization_id: string;
  user_id: string;
  role: string;
  status: string;
};
let actor: Row;
let target: Row;
let rows: Row[];
let updated: { id: string } | null;
let reads: number;
let writes: number;
let countUnavailable: boolean;
let writeFilters: Record<string, string>;

function query() {
  const filters: Record<string, string> = {};
  let updating = false;
  const match = () =>
    rows.filter((row) =>
      Object.entries(filters).every(
        ([key, value]) => row[key as keyof Row] === value,
      ),
    );
  const chain = {
    select: () => chain,
    eq(key: string, value: string) {
      filters[key] = value;
      return chain;
    },
    async neq(key: keyof Row, value: string) {
      return {
        count: countUnavailable
          ? null
          : match().filter((row) => row[key] !== value).length,
        error: null,
      };
    },
    update: () => {
      writes++;
      updating = true;
      writeFilters = filters;
      return chain;
    },
    async maybeSingle() {
      if (updating)
        return { data: match().length ? updated : null, error: null };
      reads++;
      return { data: match()[0] ?? null, error: null };
    },
  };
  return chain;
}

const remove = mock(async () => ({ data: true, error: null }));
const revalidate = mock(() => {});
mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) },
    from: query,
  }),
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({ rpc: remove }),
}));
mock.module("next/cache", () => ({ revalidatePath: revalidate }));
const { updateMemberRole, removeMember } = await import("./actions");

beforeEach(() => {
  actor = {
    id: "actor-membership",
    organization_id: "org-a",
    user_id: "actor",
    role: "admin",
    status: "active",
  };
  target = {
    ...actor,
    id: "target-membership",
    user_id: "target",
    role: "member",
  };
  rows = [actor, target];
  updated = { id: "target-membership" };
  reads = 0;
  writes = 0;
  writeFilters = {};
  countUnavailable = false;
  remove.mockClear();
  revalidate.mockClear();
});
for (const [role, status] of [
  ["admin", "inactive"],
  ["staff", "removed"],
  ["member", "active"],
]) {
  test(`${status} ${role} cannot change another member role`, async () => {
    Object.assign(actor, { role, status });
    expect(
      await updateMemberRole("org-a", "target-membership", "staff"),
    ).toHaveProperty("error");
    expect(writes).toBe(0);
  });
}
test("invalid role is refused before reads", async () => {
  expect(
    await updateMemberRole("org-a", "target-membership", "owner"),
  ).toHaveProperty("error");
  expect(reads).toBe(0);
});
test("an update rejected by RLS cannot report success", async () => {
  updated = null;
  expect(
    await updateMemberRole("org-a", "target-membership", "staff"),
  ).toHaveProperty("error");
});
test("confirmed active administrator update succeeds", async () => {
  expect(await updateMemberRole("org-a", "target-membership", "staff")).toEqual(
    { success: true },
  );
  expect(writes).toBe(1);
});
test("staff cannot assign administrator", async () => {
  actor.role = "staff";
  expect(
    await updateMemberRole("org-a", "target-membership", "admin"),
  ).toHaveProperty("error");
  expect(writes).toBe(0);
});

test("staff can promote regular members but cannot demote peers or edit themselves", async () => {
  actor.role = "staff";
  expect(await updateMemberRole("org-a", target.id, "staff")).toEqual({
    success: true,
  });
  expect(writeFilters).toMatchObject({
    organization_id: "org-a",
    id: target.id,
    role: "member",
    status: "active",
  });
  expect(revalidate).toHaveBeenCalledWith("/organization/[id]", "page");
  target.role = "staff";
  expect(await updateMemberRole("org-a", target.id, "member")).toHaveProperty(
    "error",
  );
  expect(await updateMemberRole("org-a", actor.id, "member")).toHaveProperty(
    "error",
  );
  expect(await removeMember("org-a", target.id)).toHaveProperty("error");
  expect(writes).toBe(1);
  expect(remove).not.toHaveBeenCalled();
});

test("an inactive member cannot be promoted and a foreign membership cannot be changed", async () => {
  target.status = "inactive";
  expect(await updateMemberRole("org-a", target.id, "admin")).toHaveProperty(
    "error",
  );
  target.organization_id = "org-b";
  target.status = "active";
  expect(await updateMemberRole("org-a", target.id, "admin")).toHaveProperty(
    "error",
  );
  expect(await removeMember("org-a", target.id)).toHaveProperty("error");
  expect(writes).toBe(0);
  expect(remove).not.toHaveBeenCalled();
});

test("inactive or foreign admins cannot replace a departing admin, and missing counts fail closed", async () => {
  target.status = "inactive";
  target.role = "admin";
  rows.push({
    ...target,
    id: "foreign",
    user_id: "foreign-user",
    status: "active",
    organization_id: "org-b",
  });
  expect(await removeMember("org-a", actor.id)).toHaveProperty("error");
  target.status = "active";
  countUnavailable = true;
  expect(await removeMember("org-a", actor.id)).toHaveProperty("error");
  expect(await updateMemberRole("org-a", target.id, "member")).toHaveProperty(
    "error",
  );
  expect(writes).toBe(0);
  expect(remove).not.toHaveBeenCalled();
  countUnavailable = false;
  expect(await removeMember("org-a", actor.id)).toEqual({ success: true });
  expect(remove).toHaveBeenCalledWith(
    "remove_organization_member_with_autojoin_suppression",
    {
      p_organization_id: "org-a",
      p_membership_id: actor.id,
      p_removed_by: actor.user_id,
    },
  );
});

test("the admin cannot assign their own role and repeated changes skip the write", async () => {
  expect(await updateMemberRole("org-a", actor.id, "member")).toHaveProperty(
    "error",
  );
  expect(await updateMemberRole("org-a", target.id, "member")).toEqual({
    success: true,
  });
  expect(writes).toBe(0);
});

test("inactive actors cannot use the service removal path", async () => {
  actor.status = "inactive";
  expect(await removeMember("org-a", target.id)).toHaveProperty("error");
  expect(remove).not.toHaveBeenCalled();
});
