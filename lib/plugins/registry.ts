import type { OrganizationPluginDefinition } from "@/types";

import { createPluginRegistry, createPluginPackages } from "./registry-core";
import type { EmbeddedPluginPackage } from "./sdk/adapters/embedded";
import { privatePlugins } from "./private/registry";

export { createPluginRegistry } from "./registry-core";

const pluginDefinitions: OrganizationPluginDefinition[] = [
  // Custom / Monetized plugins loaded securely via private submodules/folders:
  ...privatePlugins,
];

const registry = createPluginRegistry(pluginDefinitions, null);
const packages = createPluginPackages(registry);

export function getPluginRegistry() {
  return registry;
}

export function getRegisteredPlugin(
  key: string,
): OrganizationPluginDefinition | undefined {
  return registry.get(key);
}

export function listRegisteredPlugins(): OrganizationPluginDefinition[] {
  return [...registry.values()].sort((a, b) =>
    a.manifest.name.localeCompare(b.manifest.name),
  );
}

/**
 * The serializable contract plus the embedded implementation. Callers that only
 * need declared metadata should prefer this over the raw definition, because it
 * is the shape a separately deployed plugin can also provide.
 */
export function getRegisteredPluginPackage(
  key: string,
): EmbeddedPluginPackage | undefined {
  return packages.get(key);
}

export function listRegisteredPluginPackages(): EmbeddedPluginPackage[] {
  return [...packages.values()].sort((a, b) =>
    a.sdk.name.localeCompare(b.sdk.name),
  );
}
