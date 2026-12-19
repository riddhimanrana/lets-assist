import { beforeEach, describe, expect, mock, test } from "bun:test";

const rows = [
  {
    organization_id: "group-a",
    plugin_key: "expired",
    entitlement_active: false,
    is_active: true,
  },
  {
    organization_id: "group-a",
    plugin_key: "unregistered",
    entitlement_active: true,
    is_active: true,
  },
  {
    organization_id: "group-a",
    plugin_key: "retired",
    entitlement_active: true,
    is_active: false,
  },
  {
    organization_id: "group-b",
    plugin_key: "current",
    entitlement_active: true,
    is_active: true,
  },
];
const reads: string[] = [];
const invalidated: string[] = [];
let canAdminister = true;
let match = true;
let failRead = false;
let actor: string | null = "admin";

class Query {
  private filters: Record<string, unknown> = {};
  constructor(private table: string) {}
  eq(field: string, value: unknown) {
    this.filters[field] = value;
    return this;
  }
  select() {
    return this;
  }
  update() {
    return this;
  }
  async maybeSingle() {
    return {
      data: match
        ? {
            id: this.filters.id,
            username: "sample-group",
            setup_checklist_dismissed_at: null,
          }
        : null,
      error: null,
    };
  }
  then(resolve: (result: unknown) => void) {
    if (this.table !== "organization_plugin_access")
      throw new Error("Unexpected query");
    resolve({
      data: rows.filter((row) =>
        Object.entries(this.filters).every(
          ([k, v]) => row[k as keyof typeof row] === v,
        ),
      ),
      error: failRead ? { code: "offline" } : null,
    });
  }
}

mock.module("server-only", () => ({}));
mock.module("next/cache", () => ({
  revalidatePath: (path: string) => invalidated.push(path),
}));
mock.module("@/lib/safe-console", () => ({ safeConsole: { error: () => {} } }));
mock.module("@/lib/plugins/platform-registry", () => ({
  getPlatformPlugin: (key: string) => (key !== "unregistered" ? {} : null),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      reads.push(table);
      return new Query(table);
    },
  }),
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: actor ? { id: actor } : null }),
}));
mock.module("../settings/server/plugin-shared", () => ({
  isOrganizationAdminForSettings: async (
    organizationId: string,
    userId: string,
  ) => canAdminister && organizationId === "group-a" && userId === "admin",
}));

const { readOrganizationSetupState } = await import("./setup-checklist-query");
const { setOrganizationSetupChecklistDismissed } =
  await import("./setup-checklist-mutations");

beforeEach(() => {
  reads.length = invalidated.length = 0;
  canAdminister = match = true;
  failRead = false;
  actor = "admin";
});

describe("organization setup", () => {
  test("only an available, current grant for the selected group adds plugin setup", async () => {
    expect(
      (await readOrganizationSetupState("group-a", false))?.hasPluginAvailable,
    ).toBe(false);
    expect(
      (await readOrganizationSetupState("group-b", false))?.hasPluginAvailable,
    ).toBe(true);
    failRead = true;
    expect(await readOrganizationSetupState("group-b", false)).toBeNull();
  });

  test("resolved installs avoid an extra entitlement read", async () => {
    expect(await readOrganizationSetupState("group-a", true)).toEqual({
      hasEnabledPlugin: true,
      hasPluginAvailable: true,
      dismissedAt: null,
    });
    expect(reads).toEqual(["organizations"]);
  });

  test("wrong group, signed-out and inactive admins cannot dismiss or restore", async () => {
    expect(
      await setOrganizationSetupChecklistDismissed("group-b", true),
    ).toHaveProperty("error");
    canAdminister = false;
    expect(
      await setOrganizationSetupChecklistDismissed("group-a", true),
    ).toHaveProperty("error");
    actor = null;
    expect(
      await setOrganizationSetupChecklistDismissed("group-a", false),
    ).toHaveProperty("error");
    expect(reads).toEqual([]);
    expect(invalidated).toEqual([]);
  });

  test("a filtered-out update cannot report success or invalidate the group", async () => {
    match = false;
    expect(
      await setOrganizationSetupChecklistDismissed("group-a", true),
    ).toHaveProperty("error");
    expect(invalidated).toEqual([]);
    match = true;
    expect(
      await setOrganizationSetupChecklistDismissed("group-a", false),
    ).toEqual({ success: true });
    expect(invalidated).toEqual([
      "/organization/group-a",
      "/organization/sample-group",
    ]);
  });
});
