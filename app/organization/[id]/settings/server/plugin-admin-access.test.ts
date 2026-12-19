import { beforeEach, expect, mock, test } from "bun:test";

type Entitlement = {
  status: string;
  starts_at: string | null;
  ends_at: string | null;
  is_forced: boolean;
};

const active: Entitlement = {
  status: "active",
  starts_at: null,
  ends_at: null,
  is_forced: false,
};
let grant: Entitlement | null;
let role: string | null;
let needsChallenge = false;
let failed = false;
let userId: string | null;
const calls: Array<[string, Record<string, string>]> = [];
const routes: string[] = [];

const client = {
  from: (table: string) => {
    const filters: Record<string, string> = {};
    calls.push([table, filters]);
    const query = {
      select: () => query,
      eq: (field: string, value: string) => {
        filters[field] = value;
        return query;
      },
      maybeSingle: async () => ({
        data:
          table === "organization_members"
            ? { role }
            : table === "organizations"
              ? { username: "river-club" }
              : grant,
        error: failed ? { message: "temporary failure" } : null,
      }),
    };
    return query;
  },
};
mock.module("server-only", () => ({}));
mock.module("next/cache", () => ({
  revalidatePath: (path: string) => routes.push(path),
}));
mock.module("@/lib/supabase/admin", () => ({ getAdminClient: () => client }));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => client,
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async (options?: {
    sensitive?: boolean;
    checkMfa?: boolean;
  }) => ({
    user: userId ? { id: userId } : null,
    requiresMfa: needsChallenge && options?.sensitive && options.checkMfa,
    error: null,
  }),
}));

const { requirePluginAdmin, pluginGrantError, refreshPluginPages } =
  await import("./plugin-admin-access");
const db = client as unknown as Parameters<typeof pluginGrantError>[0];

beforeEach(() => {
  userId = "current";
  needsChallenge = false;
  role = "admin";
  failed = false;
  grant = active;
  calls.length = 0;
  routes.length = 0;
});

test("the plugin action stops before reading a grant if a fresh MFA check is required", async () => {
  needsChallenge = true;
  expect((await requirePluginAdmin("org")).success).toBe(false);
  expect(calls).toEqual([]);
});

test("the authenticated actor must have a current admin role in this organization", async () => {
  userId = null;
  expect((await requirePluginAdmin("org")).success).toBe(false);
  expect(calls).toHaveLength(0);
  userId = "current";
  for (role of [null, "member", "staff"]) {
    expect((await requirePluginAdmin("org")).success).toBe(false);
  }
  role = "admin";
  expect((await requirePluginAdmin("org")).success).toBe(true);
  expect(calls.at(-1)).toEqual([
    "organization_members",
    { organization_id: "org", user_id: "current", status: "active" },
  ]);
  failed = true;
  expect((await requirePluginAdmin("org")).success).toBe(false);
});

test("a private write reads its exact grant once and rejects stale, missing or future access", async () => {
  expect(await pluginGrantError(db, "group", "inbox", "private")).toBeNull();
  expect(calls).toEqual([
    [
      "organization_plugin_entitlements",
      { organization_id: "group", plugin_key: "inbox" },
    ],
  ]);
  for (grant of [
    null,
    { ...active, status: "inactive" },
    { ...active, ends_at: "2021-01-01" },
    { ...active, starts_at: "2099-01-01" },
    { ...active, ends_at: "invalid" },
  ]) {
    expect(
      await pluginGrantError(db, "group", "inbox", "private"),
    ).toBeTruthy();
  }
});

test("forced restrictions and failed reads also block global removals", async () => {
  expect(await pluginGrantError(db, "org", "info", "global")).toBeNull();
  expect(calls).toHaveLength(0);
  grant = { ...active, is_forced: true };
  for (const intent of ["disable", "uninstall"] as const) {
    expect(
      await pluginGrantError(db, "org", "info", "global", intent),
    ).toContain("managed");
  }
  grant = null;
  expect(
    await pluginGrantError(db, "org", "info", "global", "disable"),
  ).toBeNull();
  failed = true;
  expect(
    await pluginGrantError(db, "org", "info", "global", "disable"),
  ).toContain("Could not check");
});

test("refresh updates both public handles and stable organization ids", async () => {
  await refreshPluginPages(db, "org");
  expect(routes.sort()).toEqual([
    "/organization/org",
    "/organization/org/settings",
    "/organization/river-club",
    "/organization/river-club/settings",
  ]);
});
