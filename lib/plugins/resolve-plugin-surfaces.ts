import {
  hasSurfaceAccess,
  matchesPluginTargeting,
  normalizeTargeting,
  isRecord,
} from "./surface-access";
export { hasSurfaceAccess, matchesPluginTargeting } from "./surface-access";
import { getRegisteredPlugin } from "@/lib/plugins/registry";
import { loadAccessibleOrganizationPluginAccess } from "@/lib/plugins/organization-plugin-access";
import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getActiveOrganizationMembershipRole } from "@/lib/organization/active-membership";
import type {
  OrganizationPluginAccessRole,
  OrganizationPluginSurface,
  OrganizationPluginSurfaceRenderTargetContext,
  ResolvedOrganizationPluginSurface,
} from "@/types";

export interface ResolveOrganizationPluginSurfacesOptions {
  organizationId: string;
  surface: OrganizationPluginSurface;
  viewerRole?: OrganizationPluginAccessRole | null;
  viewerUserId?: string;
  target?: OrganizationPluginSurfaceRenderTargetContext;
  useAdminClient?: boolean;
}

export async function resolveOrganizationPluginSurfaces(
  options: ResolveOrganizationPluginSurfacesOptions,
): Promise<ResolvedOrganizationPluginSurface[]> {
  const supabase = options.useAdminClient
    ? getAdminClient()
    : await createClient();
  const viewerRole = options.viewerUserId
    ? await getActiveOrganizationMembershipRole(
        supabase,
        options.organizationId,
        options.viewerUserId,
      )
    : options.viewerRole;
  if (options.viewerUserId && !viewerRole) return [];

  const installRows = await loadAccessibleOrganizationPluginAccess({
    supabase,
    organizationIds: [options.organizationId],
  });

  const results: ResolvedOrganizationPluginSurface[] = [];

  for (const install of installRows) {
    const plugin = getRegisteredPlugin(install.plugin_key);
    if (!plugin || !plugin.renderSurface) {
      continue;
    }

    const surfaceAccess =
      plugin.manifest.surfaceAccess?.[options.surface] ??
      plugin.manifest.minimumRole ??
      "member";

    if (!hasSurfaceAccess(surfaceAccess, viewerRole)) {
      continue;
    }

    const configuration = isRecord(install.configuration)
      ? (install.configuration as Record<string, unknown>)
      : null;

    const targeting = normalizeTargeting(
      configuration && isRecord(configuration.targeting)
        ? configuration.targeting
        : undefined,
    );

    if (!matchesPluginTargeting(targeting, options.target)) {
      continue;
    }

    const node = await plugin.renderSurface(options.surface, {
      organizationId: options.organizationId,
      pluginConfiguration: configuration,
      viewerRole,
      target: options.target,
    });

    if (!node) {
      continue;
    }

    results.push({
      pluginKey: install.plugin_key,
      node,
    });
  }

  return results;
}
