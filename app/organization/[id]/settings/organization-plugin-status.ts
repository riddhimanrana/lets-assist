import type { OrganizationPluginAdminSetting } from "@/types";
import {
  formatScopeLabel,
  type MarketplaceFilter,
} from "./organization-plugin-helpers";

type Plugin = OrganizationPluginAdminSetting;

export function pluginAccessLabels(plugin: Plugin) {
  return [
    ...new Set([
      ...plugin.requiredScopes.map(formatScopeLabel),
      ...plugin.dataAccess,
    ]),
  ];
}

/** One view of availability for badges, filters and buttons. Writes still go
 * through the authorized, leased plugin transition on the server. */
export function getPluginStatus(plugin: Plugin) {
  const application = plugin.applicationRuntime;
  const applicationUpdateAvailable = Boolean(
    plugin.installed &&
    application?.enabled &&
    application.selectedVersion &&
    application.selectedVersion !== application.availableVersion,
  );
  const embeddedUpdate =
    plugin.installed && (plugin.updateAvailable || plugin.forceUpdateRequired);
  const accessible = plugin.entitled && plugin.availableInRuntime;
  const compatible = accessible && !plugin.blockedReason;
  const targetReady = accessible && plugin.updateDeployedInRuntime;
  const canInstall = !plugin.installed && compatible && targetReady;
  const canUpdate = embeddedUpdate && targetReady;
  const canEnableApplication = Boolean(
    plugin.installed && plugin.enabled && compatible && application?.canEnable,
  );
  const canToggle =
    plugin.installed &&
    !plugin.isForced &&
    accessible &&
    (plugin.enabled || (compatible && plugin.updateDeployedInRuntime));
  const canUninstall = plugin.installed && plugin.entitled && !plugin.isForced;
  const canConfigure =
    plugin.installed &&
    compatible &&
    plugin.visibility === "global" &&
    !plugin.privateCodebase;
  const waitingForPlatform =
    !plugin.availableInRuntime ||
    ((!plugin.installed || embeddedUpdate || !plugin.enabled) &&
      !plugin.updateDeployedInRuntime);
  const notice = !plugin.entitled
    ? "This organization needs access from the plugin owner."
    : waitingForPlatform
      ? "Waiting for a platform update. Check back before installing this version."
      : plugin.blockedReason ||
        (application?.enabled && !application.deploymentHealthy
          ? "The selected application has not passed its health check."
          : null);
  return {
    applicationUpdateAvailable,
    embeddedUpdate,
    hasUpdate: embeddedUpdate || applicationUpdateAvailable,
    canInstall,
    canToggle,
    canUninstall,
    canUpdate,
    canConfigure,
    canEnableApplication,
    notice,
  };
}

export function pluginCatalog(plugins: Plugin[], search = "") {
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups: Record<MarketplaceFilter | "unavailable", Plugin[]> = {
    all: [],
    installed: [],
    available: [],
    updates: [],
    unavailable: [],
  };
  for (const plugin of plugins) {
    if (terms.length) {
      const text = [
        plugin.name,
        plugin.key,
        plugin.navLabel,
        plugin.description,
        plugin.detailedDescription,
        plugin.ownerName,
        ...plugin.capabilityHighlights,
        ...pluginAccessLabels(plugin),
        ...plugin.dataAccessPurposes,
      ]
        .join(" ")
        .toLowerCase();
      if (!terms.every((term) => text.includes(term))) continue;
    }
    const status = getPluginStatus(plugin);
    groups.all.push(plugin);
    if (plugin.installed) {
      groups.installed.push(plugin);
      if (status.hasUpdate) groups.updates.push(plugin);
    } else if (status.canInstall) groups.available.push(plugin);
    else groups.unavailable.push(plugin);
  }
  return groups;
}
