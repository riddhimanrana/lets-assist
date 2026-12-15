import "server-only";
import type { OrganizationPluginDefinition } from "@/types";
import { createPluginPackages, createPluginRegistry } from "./registry-core";
import { dvhsCsfPluginManifest } from "./private/plugins/dvhs-csf/plugin-manifest";
import {
  resolveCsfPlatformFeedItems,
  resolveCsfPlatformDashboardCard,
} from "./private/plugins/dvhs-csf/services/plugin-platform";

// A feed or summary card needs data only. Importing the organization renderer
// in a Server Component also links every workspace Client Component into that
// route, even for visitors without an install. Use the same private manifest,
// signed SDK validation and resolvers. Parity is checked against the full
// registry for every gitlink, including additions and removals.
type ProjectHook = "onProjectCreate" | "onProjectClone" | "onSignup";
type PlatformPlugin = Pick<
  OrganizationPluginDefinition,
  | "manifest"
  | "resolveBehaviorHook"
  | "resolvePlatformFeedItems"
  | "resolvePlatformDashboardCard"
> & {
  lifecycle?: Pick<
    NonNullable<OrganizationPluginDefinition["lifecycle"]>,
    ProjectHook
  >;
};
type PlatformRegistration = PlatformPlugin & {
  // Report the contract without exposing install or erasure handlers.
  lifecycleHookNames: readonly (keyof NonNullable<
    OrganizationPluginDefinition["lifecycle"]
  >)[];
};
const definitions: PlatformRegistration[] = [
  {
    manifest: dvhsCsfPluginManifest,
    lifecycleHookNames: ["onDataDelete", "onInstall"],
    resolvePlatformFeedItems: resolveCsfPlatformFeedItems,
    resolvePlatformDashboardCard: resolveCsfPlatformDashboardCard,
  },
];
const packages = createPluginPackages(createPluginRegistry(definitions, null));

export function getPlatformPlugin(key: string): PlatformPlugin | undefined {
  return packages.get(key)?.definition;
}
export function platformPluginKeys() {
  return [...packages.keys()].sort();
}

// Contract synchronization only inspects lifecycle names. Actual install
// and deletion operations still use the authorized control plane.
export function platformContractDefinitions(): readonly PlatformRegistration[] {
  return definitions;
}

// Skip even the membership and install queries when no loaded plugin handles
// this event.
export function hasProjectHook(hook: ProjectHook) {
  return definitions.some(
    (plugin) => typeof plugin.lifecycle?.[hook] === "function",
  );
}

// Only project creation steps belong here. Organization navigation and
// workspace renderers stay in the full registry on organization routes.
export function hasProjectSteps() {
  return definitions.some(
    (plugin) => typeof plugin.resolveBehaviorHook === "function",
  );
}
