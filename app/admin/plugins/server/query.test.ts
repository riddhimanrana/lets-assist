import { beforeEach, expect, mock, test } from "bun:test";

let authorized = true;
let authReads = 0;
let serviceClients = 0;
let peak = 0;
let active = 0;
let badTable = "";
let loseStatus = false;
let syncError = false;
let contractCalls = 0;
let truncateCatalog = false;
let missingView = false;
const keys = Array.from({ length: 1005 }, (_, i) =>
  String(i + 1).padStart(4, "0"),
);
const catalog = [
  { key: "example", name: "Example", latest_version: "1.0.0", is_active: true },
];
const first = keys.at(-1)!;
const orgRows = keys.map((id) => ({
  id,
  name: "Group " + id,
  username: "g" + id,
}));
const installs = keys.slice(-13).map((id) => ({
  id,
  organization_id: id,
  plugin_key: "example",
  enabled: true,
  installed_version: "1.0.0",
}));
const access = installs.map((row) => ({
  ...row,
  status: "active",
  updated_at: "2026-02-13",
}));
const tables: Record<string, Array<{ id: string }>> = {
  organizations: orgRows,
  organization_plugin_access: access,
  organization_plugin_entitlements: access,
  organization_plugin_installs: installs,
  organization_plugin_data_boundaries: [],
  organization_plugin_feature_flags: installs,
};
const reads: string[] = [];
class Inventory {
  after = "";
  requestedCount = false;
  constructor(private table: string) {}
  select(_projection: string, options: { count?: string }) {
    this.requestedCount = options?.count === "exact";
    return this;
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }
  not(...args: unknown[]) {
    expect(args).toEqual(["entitlement_id", "is", null]);
    return this;
  }
  eq(...args: unknown[]) {
    expect(args).toEqual(["flag_key", "application-runtime"]);
    return this;
  }
  gt(column: string, value: string) {
    expect(column).toBe(
      this.table === "organization_plugin_access" ? "entitlement_id" : "id",
    );
    this.after = value;
    return this;
  }
  returns() {
    reads.push(this.table);
    if (this.table === "plugins")
      return { data: catalog, count: truncateCatalog ? 2 : 1, error: null };
    if (
      this.table === badTable ||
      (this.table === "organization_plugin_access" && missingView)
    )
      return {
        data: null,
        count: null,
        error: {
          code: missingView ? "42P01" : "42501",
          message: "server-only detail",
        },
      };
    const rows = tables[this.table];
    expect(rows).toBeDefined();
    expect(this.requestedCount).toBe(!this.after);
    // Simulate a PostgREST server that caps a page below the requested limit.
    const cap = this.table === "organizations" ? 400 : 8;
    return {
      data: rows.filter((row) => row.id > this.after).slice(0, cap),
      count: this.requestedCount ? rows.length : null,
      error: null,
    };
  }
}
const db = {
  from(table: string) {
    return new Inventory(table);
  },
  async rpc(_method: string, params: { p_organization_id: string }) {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    if (loseStatus && params.p_organization_id === first)
      throw new Error("sensitive provider exception");
    return {
      data: { applicationEnabled: true, deploymentHealthy: true },
      error: null,
    };
  },
};
mock.module("@/app/admin/actions", () => ({
  checkSuperAdmin: async () => {
    authReads++;
    return { isAdmin: authorized };
  },
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => {
    serviceClients++;
    return db;
  },
}));
mock.module("@/lib/plugins/application-environment", () => ({
  resolvePluginApplicationEnvironment: () => "development",
}));
mock.module("@/lib/plugins/published-releases", () => ({
  publishedPluginReleases: [
    {
      pluginKey: "example",
      runtimeProfile: "application",
      version: "1.0.0",
      signer: null,
    },
  ],
}));
mock.module("@/lib/plugins/runtime-contracts", () => ({
  syncRegisteredPluginRuntimeContracts: async (rows: unknown) => {
    contractCalls++;
    expect(rows).toBe(catalog);
    if (syncError) throw new Error("sensitive plugin configuration");
  },
}));
const { getPluginControlPlaneData: read } = await import("./query");
beforeEach(() => {
  authReads = serviceClients = peak = active = contractCalls = 0;
  authorized = true;
  badTable = "";
  truncateCatalog = loseStatus = syncError = missingView = false;
  reads.length = 0;
});
test("every read checks the current admin before the service client or sync", async () => {
  expect((await read()).organizations.length).toBe(1005);
  authorized = false;
  const denied = await read();
  expect(denied.unauthorized).toBe(true);
  expect(denied.entitlements).toEqual([]);
  expect(authReads).toBe(2);
  expect(serviceClients).toBe(1);
  expect(contractCalls).toBe(1);
});
test("complete organization, entitlement and install pages feed a bounded set of health checks", async () => {
  const data = await read();
  expect(data.error).toBeUndefined();
  expect(data.warning).toBeUndefined();
  expect(reads.filter((table) => table === "organizations")).toHaveLength(3);
  expect(reads.filter((table) => table === "plugins")).toHaveLength(1);
  expect(data.plugins[0].installed_count).toBe(13);
  expect(data.entitlements).toHaveLength(13);
  expect(data.entitlements.at(-1)?.organization_name).toBe("Group " + first);
  expect(data.installRuntimes).toHaveLength(13);
  expect(data.installRuntimes.every((row) => row.deployment_healthy)).toBe(
    true,
  );
  expect(peak).toBe(4);
  expect(contractCalls).toBe(1);
});
test("permission errors and truncated catalogs never turn into partial lists or fallback queries", async () => {
  badTable = "organization_plugin_access";
  const refused = await read();
  expect(refused.error).toContain("entitlements");
  expect(reads).not.toContain("organization_plugin_entitlements");
  expect(JSON.stringify(refused)).not.toContain("server-only");
  badTable = "";
  truncateCatalog = true;
  expect((await read()).error).toContain("catalog");
  expect(contractCalls).toBe(0);
});
test("only a missing access view uses the legacy entitlement source", async () => {
  missingView = true;
  const result = await read();
  expect(reads).toContain("organization_plugin_entitlements");
  expect(result.entitlements).toHaveLength(13);
});
test("unknown deployment health stays unknown and internal errors stay private", async () => {
  loseStatus = syncError = true;
  const data = await read();
  expect(data.warning).toContain("health");
  expect(data.warning).toContain("contracts");
  expect(data.installRuntimes.at(-1)?.deployment_healthy).toBeNull();
  expect(data.installRuntimes.at(-1)?.application_enabled).toBe(true);
  expect(JSON.stringify(data)).not.toContain("sensitive");
});

test("a failed flag read never turns an unconfirmed selection into a disabled app", async () => {
  badTable = "organization_plugin_feature_flags";
  loseStatus = true;
  const data = await read();
  expect(data.warning).toContain("selections");
  expect(data.installRuntimes.at(-1)?.application_enabled).toBeNull();
  expect(data.installRuntimes[0]?.application_enabled).toBe(true);
  expect(JSON.stringify(data)).not.toContain("server-only");
});
