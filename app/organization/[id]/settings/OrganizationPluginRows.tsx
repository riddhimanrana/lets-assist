"use client";

import {
  Loader2,
  MoreHorizontal,
  Settings2,
  ShieldAlert,
  Store,
  Trash2,
  Wrench,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";
import type { OrganizationPluginAdminSetting } from "@/types";

import {
  formatLastUpdated,
  formatOwnerTypeLabel,
  type PluginRowActions,
} from "./organization-plugin-helpers";

import {
  getPluginStatus,
  pluginAccessLabels,
} from "./organization-plugin-status";

function PluginDetails({ plugin }: { plugin: OrganizationPluginAdminSetting }) {
  const permissions = pluginAccessLabels(plugin);
  if (!plugin.capabilityHighlights.length && !permissions.length) return null;
  return (
    <details className="text-sm">
      <summary className="focus-visible:ring-ring w-fit cursor-pointer rounded-sm py-2 font-medium focus-visible:ring-2">
        Features and permissions
      </summary>
      {plugin.capabilityHighlights.length > 0 && (
        <ul className="text-muted-foreground grid list-disc gap-1 pl-5">
          {plugin.capabilityHighlights.map((feature) => (
            <li key={feature}>{feature}</li>
          ))}
        </ul>
      )}
      {permissions.length > 0 && (
        <>
          <p className="mt-2 mb-1 font-medium">Access requested</p>
          <ul className="text-muted-foreground grid list-disc gap-1 pl-5">
            {permissions.map((entry) => (
              <li key={entry}>{entry}</li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}

/** A catalog entry may still be waiting for access or a platform deployment. */
export function AvailablePluginRow({
  plugin,
  actions,
}: {
  plugin: OrganizationPluginAdminSetting;
  actions: PluginRowActions;
}) {
  const isInstallUpdating =
    actions.updatingActionId === `${plugin.key}:install`;
  const isPrivatePlugin =
    plugin.visibility === "private" || plugin.privateCodebase;
  const { canInstall, notice } = getPluginStatus(plugin);
  const busy = actions.updatingActionId !== null;

  return (
    <Item
      variant="outline"
      className="min-w-0 flex-wrap items-start [overflow-wrap:anywhere]"
    >
      <ItemContent className="min-w-0 basis-56">
        <ItemTitle className="max-w-full flex-wrap">
          {plugin.name}
          {plugin.navLabel !== plugin.name && (
            <Badge variant="outline">{plugin.navLabel}</Badge>
          )}
          {isPrivatePlugin && <Badge variant="secondary">Private</Badge>}
          {plugin.isForced && <Badge variant="warning">Forced</Badge>}
        </ItemTitle>
        <ItemDescription className="line-clamp-none">
          {plugin.detailedDescription ||
            plugin.description ||
            "No description available."}
        </ItemDescription>
        <p className="text-muted-foreground text-sm">
          {plugin.ownerName} · {formatOwnerTypeLabel(plugin.ownerType)} · v
          {plugin.latestVersion}
          {plugin.requiredScopes.length > 0
            ? ` · ${plugin.requiredScopes.length} permission${plugin.requiredScopes.length === 1 ? "" : "s"}`
            : ""}
        </p>
        <PluginDetails plugin={plugin} />
        {notice && <p className="text-warning text-sm">{notice}</p>}
      </ItemContent>

      <ItemActions className="max-w-full flex-wrap">
        {plugin.dataDeletionAvailable ? (
          <Button
            type="button"
            variant="destructive-ghost"
            disabled={busy}
            onClick={() => actions.onRequestDataDeletion(plugin)}
          >
            <ShieldAlert data-icon="inline-start" />
            Delete retained data
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          onClick={() => actions.onRequestAction(plugin, "install")}
          disabled={busy || !canInstall}
        >
          {isInstallUpdating ? (
            <>
              <Loader2
                data-icon="inline-start"
                className="motion-safe:animate-spin"
              />
              Installing…
            </>
          ) : (
            <>
              <Store data-icon="inline-start" />
              Install
            </>
          )}
        </Button>
      </ItemActions>
    </Item>
  );
}

/**
 * An installed plugin: what it is, an enable switch, Configure, and the less
 * common actions (runtime switch, uninstall) in an overflow menu.
 */
export function InstalledPluginRow({
  plugin,
  actions,
}: {
  plugin: OrganizationPluginAdminSetting;
  actions: PluginRowActions;
}) {
  const { updatingActionId } = actions;
  const isToggleUpdating = updatingActionId === `${plugin.key}:toggle`;
  const isVersionUpdating = updatingActionId === `${plugin.key}:update`;
  const isRuntimeUpdating =
    updatingActionId === `${plugin.key}:application-runtime`;
  const isUninstalling = updatingActionId === `${plugin.key}:uninstall`;
  const busy = updatingActionId !== null;
  const {
    canToggle,
    canConfigure,
    canUninstall,
    canUpdate,
    applicationUpdateAvailable,
    canEnableApplication,
    notice,
  } = getPluginStatus(plugin);

  return (
    <Item
      variant="outline"
      className="min-w-0 flex-wrap items-start [overflow-wrap:anywhere]"
    >
      <ItemContent className="min-w-0 basis-56">
        <ItemTitle className="max-w-full flex-wrap">
          {plugin.name}
          {plugin.isForced && <Badge variant="warning">Forced</Badge>}
          {applicationUpdateAvailable || plugin.updateAvailable ? (
            <Badge variant="info">Update</Badge>
          ) : null}
          {plugin.forceUpdateRequired ? (
            <Badge variant="destructive">Required</Badge>
          ) : null}
        </ItemTitle>
        <ItemDescription className="line-clamp-none">
          {plugin.detailedDescription ||
            plugin.description ||
            "No description available."}
        </ItemDescription>
        <p className="text-muted-foreground text-sm">
          {plugin.ownerName} · {formatOwnerTypeLabel(plugin.ownerType)} ·
          Installed {plugin.installedVersion || plugin.latestVersion}
          {plugin.lastUpdatedAt &&
            ` · Catalog updated ${formatLastUpdated(plugin.lastUpdatedAt)}`}
        </p>

        {plugin.applicationRuntime && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              {plugin.applicationRuntime.enabled
                ? "Application selected"
                : "Embedded version selected"}
            </Badge>
            <span className="text-muted-foreground text-sm">
              Application {plugin.applicationRuntime.version} ·{" "}
              {plugin.applicationRuntime.deploymentHealthy
                ? "Health check passed"
                : "Waiting for health check"}
            </span>
          </div>
        )}
        {notice && <p className="text-warning text-sm">{notice}</p>}
        <PluginDetails plugin={plugin} />
        {plugin.visibility === "private" && plugin.entitled && (
          <a
            href="mailto:support@lets-assist.com?subject=Private%20plugin%20settings"
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring w-fit rounded-sm py-1 text-sm underline underline-offset-4 focus-visible:ring-2"
          >
            Email support about settings
          </a>
        )}
      </ItemContent>

      <ItemActions className="max-w-full flex-wrap">
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <Switch
            checked={plugin.enabled}
            aria-label={`${plugin.enabled ? "Disable" : "Enable"} ${plugin.name}`}
            onCheckedChange={(checked) => {
              actions.onToggle(plugin, checked);
            }}
            disabled={busy || !canToggle}
          />
          <span className="text-muted-foreground">
            {isToggleUpdating
              ? "Saving…"
              : plugin.enabled
                ? "Enabled"
                : "Disabled"}
          </span>
        </label>

        {plugin.applicationRuntime && applicationUpdateAvailable ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              actions.handleApplicationRuntime(plugin, true);
            }}
            disabled={busy || !canEnableApplication}
          >
            {isRuntimeUpdating ? (
              <>
                <Loader2
                  data-icon="inline-start"
                  className="motion-safe:animate-spin"
                />
                Updating application…
              </>
            ) : (
              `Update application ${plugin.applicationRuntime.availableVersion}`
            )}
          </Button>
        ) : null}

        {plugin.updateAvailable || plugin.forceUpdateRequired ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              actions.onUpdate(plugin.key);
            }}
            disabled={busy || !canUpdate}
          >
            {isVersionUpdating ? (
              <>
                <Loader2
                  data-icon="inline-start"
                  className="motion-safe:animate-spin"
                />
                Updating…
              </>
            ) : (
              <>
                <Wrench data-icon="inline-start" />
                {plugin.updateDeployedInRuntime
                  ? "Update"
                  : "Update pending deployment"}
              </>
            )}
          </Button>
        ) : null}

        {canConfigure && (
          <Button
            type="button"
            variant="outline"
            onClick={() => actions.onConfigure(plugin)}
            disabled={busy}
          >
            <Settings2 data-icon="inline-start" />
            Configure
          </Button>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={busy}
                aria-label={`More actions for ${plugin.name}`}
              />
            }
          >
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            {plugin.applicationRuntime ? (
              <>
                <DropdownMenuItem
                  onClick={() => {
                    actions.handleApplicationRuntime(
                      plugin,
                      !plugin.applicationRuntime?.enabled,
                    );
                  }}
                  disabled={
                    busy ||
                    (!plugin.applicationRuntime.enabled &&
                      !canEnableApplication)
                  }
                >
                  {isRuntimeUpdating
                    ? "Switching…"
                    : plugin.applicationRuntime.enabled
                      ? `Use embedded ${plugin.installedVersion || plugin.latestVersion}`
                      : `Use application ${plugin.applicationRuntime.availableVersion}`}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            ) : null}
            <DropdownMenuItem
              variant="destructive"
              onClick={() => actions.onRequestAction(plugin, "uninstall")}
              disabled={busy || !canUninstall}
            >
              <Trash2 />
              {isUninstalling
                ? "Uninstalling…"
                : plugin.isForced
                  ? "Uninstall (forced plugin)"
                  : "Uninstall"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ItemActions>
    </Item>
  );
}
