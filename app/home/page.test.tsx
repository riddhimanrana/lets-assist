import { beforeEach, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));
let appMetadata: Record<string, unknown>;
let outage = false;
let confirmed = false;
const checkSuperAdmin = mock(async () => ({ isAdmin: confirmed }));
mock.module("@/app/admin/server/auth", () => ({ checkSuperAdmin }));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () =>
    outage
      ? { user: null, error: { status: 503 } }
      : {
          user: {
            id: "viewer",
            app_metadata: appMetadata,
            user_metadata: { role: "super_admin", is_super_admin: true },
          },
          error: null,
        },
}));
const readProfile = mock(async () => ({
  data: { full_name: "Test" },
  error: null,
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      expect(table).toBe("profiles");
      return {
        select: () => ({
          eq: (field: string, id: string) => {
            expect([field, id]).toEqual(["id", "viewer"]);
            return { maybeSingle: readProfile };
          },
        }),
      };
    },
  }),
}));
function Header() {
  return null;
}
function Shortcut() {
  return null;
}
mock.module("@/components/layout/PageHeader", () => ({ PageHeader: Header }));
mock.module("./HomeHeaderActions", () => ({ HomeHeaderActions: Shortcut }));
mock.module("@/components/auth/EmailConfirmationModal", () => ({
  EmailConfirmationModal: () => null,
}));
mock.module("@/components/auth/EmailVerificationToast", () => ({
  EmailVerificationToast: () => null,
}));
mock.module("@/components/projects/ProjectsInfiniteScroll", () => ({
  ProjectsInfiniteScroll: () => null,
}));
mock.module("@/components/plugins/PluginFeedSection", () => ({
  PluginFeedSection: () => null,
}));
mock.module("@/components/home/HomeOrganizationLinks", () => ({
  HomeOrganizationLinks: () => null,
}));
const { default: Home } = await import("./page");
beforeEach(() => {
  outage = false;
  confirmed = false;
  appMetadata = {};
  readProfile.mockClear();
  checkSuperAdmin.mockClear();
});
async function shortcutVisible() {
  const page = await Home({ searchParams: Promise.resolve({}) });
  const header = page.props.children[2].props.children[0];
  expect(header.type).toBe(Header);
  expect(header.props.actions.type).toBe(Shortcut);
  return header.props.actions.props.isAdmin;
}
test("self-edited metadata cannot trigger the privileged lookup or expose a shortcut", async () => {
  confirmed = true;
  expect(await shortcutVisible()).toBe(false);
  expect(checkSuperAdmin).not.toHaveBeenCalled();
  expect(readProfile).toHaveBeenCalledTimes(1);
});
test("a positive claim needs fresh admin confirmation on this request", async () => {
  appMetadata = { role: "super_admin" };
  expect(await shortcutVisible()).toBe(false);
  expect(checkSuperAdmin).toHaveBeenCalledTimes(1);
  confirmed = true;
  appMetadata = { is_super_admin: true };
  expect(await shortcutVisible()).toBe(true);
  expect(checkSuperAdmin).toHaveBeenCalledTimes(2);
});
test("temporary authentication outages do not redirect signed-in viewers", async () => {
  outage = true;
  await expect(shortcutVisible()).rejects.toThrow("temporarily unavailable");
  expect(checkSuperAdmin).not.toHaveBeenCalled();
  expect(readProfile).not.toHaveBeenCalled();
});
