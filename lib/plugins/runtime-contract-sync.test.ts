import { beforeEach, expect, mock, test } from "bun:test";

const entries = ["one", "two"].map((key) => ({
  manifest: {
    key,
    version: "3.0.0",
    routes: [{ label: "Home", path: "/home", missing: undefined }],
    requiredScopes: ["projects:read", "projects:write"],
  },
}));
const catalog = entries.map(({ manifest }) => ({
  key: manifest.key,
  latest_version: manifest.version,
  is_active: true,
}));
type Stored = Record<string, unknown> & { plugin_key: string };
const existing = new Map<string, Stored>();
const reads: string[] = [];
const writes: string[][] = [];
let truncated = false;
let unpublished = false;
let loseReply = false;
class Query {
  constructor(private table: string) {}
  select(columns: string) {
    if (this.table === "plugin_runtime_contracts") {
      expect(columns).toContain("storage_access");
      expect(columns).not.toContain("synced_at");
      expect(columns).not.toContain("updated_at");
    }
    return this;
  }
  eq(field: string, value: string) {
    expect([field, value]).toEqual(["status", "published"]);
    return this;
  }
  in(field: string, values: string[]) {
    if (field === "version") {
      expect(values).toEqual(["3.0.0"]);
      return {
        data: catalog.map((row) => ({
          plugin_key: row.key,
          version: unpublished ? "2.0.0" : row.latest_version,
        })),
        error: null,
      };
    }
    if (this.table === "plugins") return { data: catalog, error: null };
    return this;
  }
  returns() {
    return {
      data: [...existing.values()],
      count: existing.size + Number(truncated),
      error: null,
    };
  }
  upsert(rows: Stored[], options: unknown) {
    expect(this.table).toBe("plugin_runtime_contracts");
    expect(options).toEqual({ onConflict: "plugin_key" });
    writes.push(rows.map((r) => r.plugin_key));
    for (const row of rows) {
      // Simulate JSONB property reordering and removal of JS-only fields.
      existing.set(row.plugin_key, {
        ...JSON.parse(JSON.stringify(row)),
        routes: [{ path: "/home", label: "Home" }],
        updated_at: "2000-01-01",
        synced_at: "2000-01-01",
      });
    }
    if (loseReply) throw new Error("Response lost");
    return { error: null };
  }
}
mock.module("@/lib/plugins/platform-registry", () => ({
  platformContractDefinitions: () => entries,
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from(table: string) {
      reads.push(table);
      return new Query(table);
    },
  }),
}));
const { syncRegisteredPluginRuntimeContracts: sync } =
  await import("./runtime-contracts");

beforeEach(() => {
  existing.clear();
  reads.length = 0;
  writes.length = 0;
  truncated = false;
  unpublished = false;
  loseReply = false;
});
test("reuses the admin catalog, compares JSONB structurally and repairs only drifted rows", async () => {
  expect((await sync(catalog)).synced).toBe(2);
  expect(await sync(catalog)).toEqual({ synced: 0, skipped: ["one", "two"] });
  existing.get("one")!.required_scopes = ["projects:write", "projects:read"];
  expect(await sync(catalog)).toEqual({ synced: 1, skipped: ["two"] });
  expect(reads).not.toContain("plugins");
  expect(writes).toEqual([["one", "two"], ["one"]]);
});
test("a lost receipt reconciles on the next read, without a second write", async () => {
  loseReply = true;
  await expect(sync()).rejects.toThrow("Response lost");
  expect((await sync()).synced).toBe(0);
  expect(writes).toHaveLength(1);
  expect(reads.filter((table) => table === "plugins")).toHaveLength(2);
});
test("incomplete storage reads and unpublished releases cannot authorize sync", async () => {
  truncated = true;
  await expect(sync(catalog)).rejects.toThrow("confirm");
  truncated = false;
  unpublished = true;
  await expect(sync(catalog)).rejects.toThrow("published release");
  expect(writes).toHaveLength(0);
});
