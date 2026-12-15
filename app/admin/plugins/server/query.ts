"use server";

import { isArchivedPlugin } from "@/lib/plugins/archived-plugins";
import "server-only";

import { mapWithConcurrency } from "@/lib/async/map-with-concurrency";
import { readKeysetRows } from "@/lib/supabase/read-keyset";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  coalescePluginVersion,
  isPluginVersionBehind,
} from "@/lib/plugins/versioning";
import { resolvePluginApplicationEnvironment } from "@/lib/plugins/application-environment";
import { publishedPluginReleases } from "@/lib/plugins/published-releases";
import { syncRegisteredPluginRuntimeContracts } from "@/lib/plugins/runtime-contracts";
import { checkSuperAdmin } from "@/app/admin/actions";
import {
  isMissingPluginSchemaError,
  type EntitlementBaseRow,
  type PluginCatalogBaseRow,
  type PluginCatalogControlRow,
  type PluginControlPlaneData,
  type PluginDataBoundaryRow,
  type PluginEntitlementRow,
  type PluginInstallRow,
  type PluginInstallRuntimeSummary,
  type PluginOrganizationOption,
  type PluginRuntimeProfileSummary,
} from "./shared";

type ApplicationRuntimeStatus = {
  applicationEnabled?: boolean;
  applicationVersion?: string | null;
  deploymentHealthy?: boolean;
  deploymentId?: string | null;
};

type ApplicationRuntimeFlagRow = {
  organization_id: string;
  plugin_key: string;
  enabled: boolean;
  metadata: Record<string, unknown> | null;
};

type Service = ReturnType<typeof getAdminClient>;
type Boundary = Omit<
  PluginDataBoundaryRow,
  "organization_name" | "organization_slug"
>;

// The consolidated access view also includes installs without an entitlement.
// Page just the entitlements by their unique ID. Other lists use their own PK.
async function inventory<T>(
  service: Service,
  table:
    | "organizations"
    | "organization_plugin_access"
    | "organization_plugin_entitlements"
    | "organization_plugin_installs"
    | "organization_plugin_data_boundaries"
    | "organization_plugin_feature_flags",
  columns: string,
) {
  const key = table === "organization_plugin_access" ? "entitlement_id" : "id";
  let missing = false;
  const rows = await readKeysetRows<T & { id: string }>(async (after) => {
    const query = service
      .from(table)
      .select(columns, after ? {} : { count: "exact" })
      .order(key)
      .limit(500);
    if (key === "entitlement_id") query.not(key, "is", null);
    if (table === "organization_plugin_feature_flags")
      query.eq("flag_key", "application-runtime");
    if (after) query.gt(key, after);
    const result = await query.returns<(T & { id: string })[]>();
    missing = isMissingPluginSchemaError(result.error);
    return result;
  });
  return { rows, missing };
}

async function listEntitlements(service: Service) {
  const access = await inventory<EntitlementBaseRow>(
    service,
    "organization_plugin_access",
    "id:entitlement_id,organization_id,plugin_key,status:entitlement_status,starts_at:entitlement_starts_at,ends_at:entitlement_ends_at,is_forced:entitlement_is_forced,updated_at:entitlement_updated_at",
  );
  if (!access.missing) return access.rows;
  const fallback = await inventory<EntitlementBaseRow>(
    service,
    "organization_plugin_entitlements",
    "id,organization_id,plugin_key,status,starts_at,ends_at,is_forced,updated_at",
  );
  return fallback.rows;
}

function unavailable(error: string): PluginControlPlaneData {
  return {
    plugins: [],
    entitlements: [],
    dataBoundaries: [],
    organizations: [],
    runtimeProfiles: [],
    installRuntimes: [],
    error,
  };
}

export async function getPluginControlPlaneData(): Promise<PluginControlPlaneData> {
  "use server";
  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) return { ...unavailable("Unauthorized"), unauthorized: true };
  try {
    return await readControlPlane(getAdminClient());
  } catch {
    return unavailable("Could not load plugin controls. Try again.");
  }
}

async function readControlPlane(
  service: Service,
): Promise<PluginControlPlaneData> {
  const [
    pluginsResult,
    { rows: organizations },
    access,
    boundaries,
    { rows: installs },
    { rows: runtimeFlags },
  ] = await Promise.all([
    service
      .from("plugins")
      .select(
        "key, name, description, visibility, is_active, latest_version, force_update_version, code_repository, code_reference, private_codebase, updated_at",
        { count: "exact" },
      )
      .order("name")
      .returns<PluginCatalogBaseRow[]>(),
    inventory<PluginOrganizationOption>(
      service,
      "organizations",
      "id,name,username",
    ),
    listEntitlements(service),
    inventory<Boundary>(
      service,
      "organization_plugin_data_boundaries",
      "id,organization_id,plugin_key,boundary_status,data_schema,data_prefix,isolation_mode,direct_client_access,updated_at",
    ),
    inventory<PluginInstallRow>(
      service,
      "organization_plugin_installs",
      "id,organization_id,plugin_key,enabled,installed_version,desired_version,update_policy",
    ),
    inventory<ApplicationRuntimeFlagRow>(
      service,
      "organization_plugin_feature_flags",
      "id,organization_id,plugin_key,enabled,metadata",
    ),
  ]);
  const catalog = pluginsResult.data;
  if (pluginsResult.error || !catalog || pluginsResult.count !== catalog.length)
    return unavailable("Could not confirm the full plugin catalog.");
  if (!organizations) return unavailable("Could not load all organizations.");
  if (!access) return unavailable("Could not load all plugin entitlements.");
  if (!installs) return unavailable("Could not load all plugin installs.");
  if (!boundaries.rows && !boundaries.missing)
    return unavailable("Could not load all plugin data boundaries.");

  const warnings: string[] = [];
  if (boundaries.missing)
    warnings.push("Plugin data boundaries are unavailable.");
  if (!runtimeFlags)
    warnings.push("Application runtime selections could not be loaded.");

  organizations.sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  const organizationNameById = new Map(
    organizations.map((organization) => [organization.id, organization]),
  );
  const installsByPlugin = new Map<string, PluginInstallRow[]>();
  for (const install of installs) {
    if (!installsByPlugin.has(install.plugin_key))
      installsByPlugin.set(install.plugin_key, []);
    installsByPlugin.get(install.plugin_key)?.push(install);
  }
  function withOrganization<
    T extends { organization_id: string; updated_at: string; id: string },
  >(rows: T[]) {
    return rows
      .sort(
        (a, b) =>
          b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id),
      )
      .map((row) => {
        const organization = organizationNameById.get(row.organization_id);
        return {
          ...row,
          organization_name: organization?.name ?? "Unknown organization",
          organization_slug: organization?.username ?? null,
        };
      });
  }

  const entitlements: PluginEntitlementRow[] = withOrganization(access);
  const dataBoundaries: PluginDataBoundaryRow[] = withOrganization(
    boundaries.rows ?? [],
  );
  const contractSync = syncRegisteredPluginRuntimeContracts(catalog).then(
    () => true,
    () => false,
  );

  const plugins = catalog
    .filter((plugin) => !isArchivedPlugin(plugin.key))
    .map((plugin) => {
      const pluginInstalls = installsByPlugin.get(plugin.key) ?? [];

      const installedCount = pluginInstalls.filter(
        (install) => install.enabled,
      ).length;
      const forcePendingCount = plugin.force_update_version
        ? pluginInstalls.filter((install) => {
            if (!install.enabled) return false;
            const installedVersion = coalescePluginVersion(
              install.installed_version,
              plugin.latest_version,
            );
            return isPluginVersionBehind(
              installedVersion,
              plugin.force_update_version,
            );
          }).length
        : 0;

      return {
        ...plugin,
        installed_count: installedCount,
        force_pending_count: forcePendingCount,
      } satisfies PluginCatalogControlRow;
    });

  const runtimeProfiles: PluginRuntimeProfileSummary[] =
    publishedPluginReleases.map((release) => ({
      plugin_key: release.pluginKey,
      profile: release.runtimeProfile,
      version: release.version,
      signed: release.signer !== null,
      project_name: release.buildArtifact?.projectName ?? null,
      project_id: release.buildArtifact?.projectId ?? null,
    }));

  const runtimeFlagByInstall = new Map(
    (runtimeFlags ?? []).map((flag) => [
      `${flag.organization_id}:${flag.plugin_key}`,
      flag,
    ]),
  );
  const applicationEnvironment = resolvePluginApplicationEnvironment();
  const applicationPluginKeys = new Set(
    runtimeProfiles
      .filter((release) => release.profile === "application")
      .map((release) => release.plugin_key),
  );

  const statusByInstall = new Map<string, ApplicationRuntimeStatus>();
  if (applicationEnvironment) {
    const statusRows = await mapWithConcurrency(
      installs.filter((install) =>
        applicationPluginKeys.has(install.plugin_key),
      ),
      4,
      async (install) => {
        const key = `${install.organization_id}:${install.plugin_key}`;
        try {
          const { data, error } = await service.rpc(
            "get_plugin_application_runtime_admin_status",
            {
              p_organization_id: install.organization_id,
              p_plugin_key: install.plugin_key,
              p_environment: applicationEnvironment,
            },
          );
          return {
            key,
            status: error || !data ? null : (data as ApplicationRuntimeStatus),
          };
        } catch {
          return { key, status: null };
        }
      },
    );
    if (statusRows.some((row) => !row.status))
      warnings.push(
        "Some application deployment health checks could not be loaded.",
      );
    for (const row of statusRows) {
      if (row.status) statusByInstall.set(row.key, row.status);
    }
  }

  const installRuntimes: PluginInstallRuntimeSummary[] = installs.map(
    (install) => {
      const key = `${install.organization_id}:${install.plugin_key}`;
      const flag = runtimeFlagByInstall.get(key);
      const status = statusByInstall.get(key);
      const metadata = flag?.metadata ?? {};
      const metadataEnvironment = metadata.environment;
      const metadataVersion = metadata.runtimeVersion;
      const metadataDeploymentId = metadata.deploymentId;

      return {
        organization_id: install.organization_id,
        organization_name:
          organizationNameById.get(install.organization_id)?.name ??
          "Unknown organization",
        plugin_key: install.plugin_key,
        enabled: install.enabled,
        installed_version: install.installed_version,
        desired_version: install.desired_version,
        update_policy: install.update_policy,
        application_enabled:
          status?.applicationEnabled ??
          flag?.enabled ??
          (runtimeFlags ? false : null),
        application_environment:
          status && applicationEnvironment
            ? applicationEnvironment
            : metadataEnvironment === "development" ||
                metadataEnvironment === "production"
              ? metadataEnvironment
              : null,
        application_version:
          status?.applicationVersion ??
          (typeof metadataVersion === "string" ? metadataVersion : null),
        deployment_healthy: status ? (status.deploymentHealthy ?? false) : null,
        deployment_id:
          status?.deploymentId ??
          (typeof metadataDeploymentId === "string"
            ? metadataDeploymentId
            : null),
      } satisfies PluginInstallRuntimeSummary;
    },
  );

  if (!(await contractSync))
    warnings.push(
      "Could not verify or sync plugin contracts. Check the catalog and published versions.",
    );
  return {
    plugins,
    entitlements,
    dataBoundaries,
    organizations,
    runtimeProfiles,
    installRuntimes,
    warning: warnings.join(" ") || undefined,
  };
}
