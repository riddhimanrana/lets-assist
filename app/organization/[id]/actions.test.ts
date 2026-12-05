import { beforeEach, expect, mock, test } from "bun:test";

let actor: { role: string; status: string } | null;
let updated: { id: string } | null;
let reads: number;
let writes: number;
const query = {
  select: () => query,
  eq: () => query,
  update: () => {
    writes += 1;
    return query;
  },
  single: async () => ({
    data: reads++ === 0 ? actor : { user_id: "target", role: "member" },
  }),
  maybeSingle: async () => ({ data: updated, error: null }),
};
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) },
    from: () => query,
  }),
}));
mock.module("@/lib/supabase/admin", () => ({ getAdminClient: mock() }));
mock.module("next/cache", () => ({ revalidatePath: mock() }));
const { updateMemberRole } = await import("./actions");

beforeEach(() => {
  actor = { role: "admin", status: "active" };
  updated = { id: "target-membership" };
  reads = 0;
  writes = 0;
});
for (const [role, status] of [
  ["admin", "inactive"],
  ["staff", "removed"],
  ["member", "active"],
]) {
  test(`${status} ${role} cannot change another member role`, async () => {
    actor = { role, status };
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
  actor = { role: "staff", status: "active" };
  expect(
    await updateMemberRole("org-a", "target-membership", "admin"),
  ).toHaveProperty("error");
  expect(writes).toBe(0);
});
