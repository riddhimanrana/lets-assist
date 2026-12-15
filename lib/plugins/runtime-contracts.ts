import "server-only";
import { isDeepStrictEqual } from "node:util";
import { getAdminClient } from "@/lib/supabase/admin";
import { platformContractDefinitions } from "@/lib/plugins/platform-registry";
import type { OrganizationPluginDefinition } from "@/types";

type RuntimeContractRow = {
  plugin_key: string;
  manifest_version: string;
  minimum_role: string;
  routes: unknown[];
  surfaces: string[];
  behavior_hooks: string[];
  backend_capabilities: unknown[];
  data_access: unknown[];
  storage_access: unknown[];
  required_scopes: string[];
  lifecycle_hooks: string[];
  synced_at: string;
  updated_at: string;
};

type PluginReleaseDefinition = Pick<OrganizationPluginDefinition, "manifest">;
type PluginCatalogReleaseRow = {
  key: string;
  latest_version: string;
  is_active: boolean;
};
type PublishedReleaseRow = {
  plugin_key: string;
  version: string;
};

export function assertPluginReleaseAlignment(input: {
  definitions: readonly PluginReleaseDefinition[];
  catalogRows: readonly PluginCatalogReleaseRow[];
  publishedRows: readonly PublishedReleaseRow[];
}): void {
  const catalogByKey = new Map(input.catalogRows.map((row) => [row.key, row]));
  const published = new Set(
    input.publishedRows.map((row) => `${row.plugin_key}@${row.version}`),
  );

  for (const definition of input.definitions) {
    const { key, version } = definition.manifest;
    const catalog = catalogByKey.get(key);
    if (!catalog) {
      throw new Error(`Registered plugin ${key} is missing from the catalog.`);
    }
    if (!catalog.is_active) {
      throw new Error(`Registered plugin ${key} is inactive in the catalog.`);
    }
    if (catalog.latest_version !== version) {
      throw new Error(
        `Plugin ${key} manifest ${version} does not match catalog ${catalog.latest_version}.`,
      );
    }
    if (!published.has(`${key}@${version}`)) {
      throw new Error(
        `Plugin ${key}@${version} has no authoritative published release.`,
      );
    }
  }
}

function objectKeys(value: Record<string, unknown> | undefined): string[] {
  return value ? Object.keys(value).sort() : [];
}

function lifecycleKeys(definition: OrganizationPluginDefinition): string[] {
  if (!definition.lifecycle) return [];

  return Object.entries(definition.lifecycle)
    .filter(([, value]) => typeof value === "function")
    .map(([key]) => key)
    .sort();
}

export function buildPluginRuntimeContractRow(
  definition: OrganizationPluginDefinition & {
    lifecycleHookNames?: readonly string[];
  },
  now = new Date(),
): RuntimeContractRow {
  const { manifest } = definition;
  const dataAccess = manifest.dataAccess?.length
    ? manifest.dataAccess
    : (manifest.dataScope ?? []).map((relation) => ({
        schema: relation.includes(".") ? relation.split(".")[0] : "plugin_data",
        relation: relation.includes(".")
          ? relation.split(".").slice(1).join(".")
          : relation,
        access: "rls-client",
        purpose:
          "Legacy plugin data scope. Convert to structured dataAccess before revoking direct Data API exposure.",
      }));

  return {
    plugin_key: manifest.key,
    manifest_version: manifest.version,
    minimum_role: manifest.minimumRole ?? "member",
    routes: manifest.routes ?? [],
    surfaces: objectKeys(manifest.surfaceAccess),
    behavior_hooks: objectKeys(manifest.behaviorAccess),
    backend_capabilities: manifest.backendCapabilities ?? [],
    data_access: dataAccess,
    storage_access: manifest.storageAccess ?? [],
    required_scopes: manifest.requiredScopes ?? [],
    lifecycle_hooks: definition.lifecycleHookNames
      ? [...definition.lifecycleHookNames].sort()
      : lifecycleKeys(definition),
    synced_at: now.toISOString(),
    updated_at: now.toISOString(),
  };
}

export async function syncRegisteredPluginRuntimeContracts(
  currentCatalog?: readonly PluginCatalogReleaseRow[],
) {
  const service = getAdminClient();
  const definitions = platformContractDefinitions();
  const keys = definitions.map(({ manifest }) => manifest.key);
  if (!keys.length) return { synced: 0, skipped: [] as string[] };
  const expectedRows = definitions.map((item) =>
    buildPluginRuntimeContractRow(item),
  );
  // Timestamps record the last actual write. Derive the comparison and
  // projection from the same complete set of contract fields.
  const contractColumns = (
    Object.keys(expectedRows[0]) as (keyof RuntimeContractRow)[]
  ).filter((key) => key !== "updated_at" && key !== "synced_at");
  type StoredRow = Omit<RuntimeContractRow, "updated_at" | "synced_at">;
  const versions = [
    ...new Set(definitions.map(({ manifest }) => manifest.version)),
  ];
  const [catalog, published, stored] = await Promise.all([
    currentCatalog
      ? { data: currentCatalog, error: null }
      : service
          .from("plugins")
          .select("key, latest_version, is_active")
          .in("key", keys),
    service
      .from("plugin_versions")
      .select("plugin_key, version")
      .eq("status", "published")
      .in("plugin_key", keys)
      .in("version", versions),
    service
      .from("plugin_runtime_contracts")
      .select(contractColumns.join(","), { count: "exact" })
      .in("plugin_key", keys)
      .returns<StoredRow[]>(),
  ]);
  if (
    catalog.error ||
    published.error ||
    stored.error ||
    !stored.data ||
    stored.count !== stored.data.length
  ) {
    throw new Error("Could not confirm the plugin contracts.");
  }
  assertPluginReleaseAlignment({
    definitions,
    catalogRows: catalog.data ?? [],
    publishedRows: published.data ?? [],
  });
  const existing = new Map(stored.data.map((row) => [row.plugin_key, row]));
  const skipped: string[] = [];
  const changed = expectedRows.filter((row) => {
    const previous = existing.get(row.plugin_key);
    if (!previous) return true;
    // Match the database wire representation. Object key order may
    // differ in JSONB, but changing an array's order is meaningful.
    const expected = JSON.parse(JSON.stringify(row)) as RuntimeContractRow;
    if (
      !contractColumns.every((key) =>
        isDeepStrictEqual(previous[key], expected[key]),
      )
    )
      return true;
    skipped.push(row.plugin_key);
    return false;
  });
  if (changed.length) {
    const { error } = await service
      .from("plugin_runtime_contracts")
      .upsert(changed, { onConflict: "plugin_key" });
    if (error) throw new Error("Could not save the plugin contracts.");
  }
  return { synced: changed.length, skipped };
}
