import { expect, mock, test } from "bun:test";
const publicProfile = {
  id: "coordinator",
  full_name: "Example Person",
  username: "coordinator",
  avatar_url: null,
  profile_visibility: "public",
  trusted_member: true,
  created_at: null,
};
const reads: string[] = [];
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from(table: string) {
      reads.push(table);
      return {
        select(fields: string) {
          expect(fields).not.toMatch(/email|phone|\*/u);
          return this;
        },
        eq(column: string, value: string) {
          expect([column, value]).toEqual(["id", "coordinator"]);
          return this;
        },
        maybeSingle() {
          return { data: publicProfile, error: null };
        },
      };
    },
  }),
}));
const { getCreatorProfile } = await import("./access");
const { projectCoordinatorForViewer } = await import("@/lib/profile/public");
test("an ID-only action never reads an account's email or private profile", async () => {
  const result = await getCreatorProfile("coordinator");
  expect(reads).toEqual(["public_profile_read_model"]);
  expect(result.profile).toEqual({ ...publicProfile, email: null });
});
test("the project page exposes a coordinator address only to a project participant or manager", () => {
  const profile = { ...publicProfile, email: "guest@example.test" };
  const guest = { isCreator: false, canManageProject: false, hasSignup: false };
  expect(projectCoordinatorForViewer(profile, guest)).toEqual({
    ...profile,
    email: null,
  });
  expect(
    projectCoordinatorForViewer(profile, { ...guest, hasSignup: true }),
  ).toEqual(profile);
  expect(
    projectCoordinatorForViewer(profile, { ...guest, canManageProject: true }),
  ).toEqual(profile);
  const hidden = { ...profile, profile_visibility: "private" };
  expect(
    projectCoordinatorForViewer(hidden, { ...guest, hasSignup: true }),
  ).toBeNull();
  expect(
    projectCoordinatorForViewer(hidden, { ...guest, isCreator: true }),
  ).toEqual(hidden);
});
