import { getPublishedPluginRelease } from "@/lib/plugins/published-releases";
import {
  coalescePluginVersion,
  isPluginVersionBehind,
  isPluginVersionWithinContractRange,
} from "@/lib/plugins/versioning";

// A summary is still plugin data. Apply the same published install contract
// to the feed, dashboard and organization navigation before invoking a plugin.
export function compatibleInstallVersion(row: {
  plugin_key: string;
  installed_version: string | null;
  force_update_version: string | null;
}) {
  const release = getPublishedPluginRelease(row.plugin_key, "embedded");
  if (!release) return null;
  const version = coalescePluginVersion(row.installed_version, release.version);
  if (
    row.force_update_version &&
    isPluginVersionBehind(version, row.force_update_version)
  )
    return null;
  return isPluginVersionWithinContractRange(
    version,
    release.supportedInstallContracts,
  )
    ? version
    : null;
}
