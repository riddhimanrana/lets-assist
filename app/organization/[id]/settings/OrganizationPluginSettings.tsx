"use client";

import { Puzzle, Store } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { SettingsSection } from "@/components/layout/SettingsSection";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ItemGroup } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import type { OrganizationPluginAdminSetting } from "@/types";

import {
  setOrganizationPluginApplicationRuntime,
  setOrganizationPluginInstallState,
  uninstallOrganizationPlugin,
  updateOrganizationPluginToLatest,
} from "./actions";
import {
  type PluginActionConfirmation,
  type PluginActionIntent,
  type PluginRowActions,
} from "./organization-plugin-helpers";
import { OrganizationPluginActionDialog } from "./OrganizationPluginActionDialog";
import { OrganizationPluginConfigDialog } from "./OrganizationPluginConfigDialog";
import { OrganizationPluginMarketplaceDialog } from "./OrganizationPluginMarketplaceDialog";
import { InstalledPluginRow } from "./OrganizationPluginRows";
import { PluginPermanentDeletionDialog } from "./PluginPermanentDeletionDialog";
import { pluginCatalog, getPluginStatus } from "./organization-plugin-status";
import { useOrganizationPluginSettings } from "./useOrganizationPluginSettings";
import { usePluginSettingsEditor } from "./usePluginSettingsEditor";

type OrganizationPluginSettingsProps = {
  organizationId: string;
  organizationName: string;
};

export default function OrganizationPluginSettings(
  props: OrganizationPluginSettingsProps,
) {
  // A different organization always starts with blank settings and consent.
  return <PluginSettingsSection key={props.organizationId} {...props} />;
}

function PluginSettingsSection({
  organizationId,
  organizationName,
}: OrganizationPluginSettingsProps) {
  const applicationRuntimeRequestIds = useRef(new Map<string, string>());
  const { result, loading, loadSettings, updatingActionId, runAction } =
    useOrganizationPluginSettings(organizationId);
  const [marketplaceOpen, setMarketplaceOpen] = useState(false);
  const [pluginActionConfirmation, setPluginActionConfirmation] =
    useState<PluginActionConfirmation>(null);
  const [installConsentChecked, setInstallConsentChecked] = useState(false);
  const [pluginPendingDataDeletion, setPluginPendingDataDeletion] =
    useState<OrganizationPluginAdminSetting | null>(null);

  const catalog = useMemo(() => pluginCatalog(result?.plugins ?? []), [result]);
  const enabledCount = catalog.installed.filter(
    (plugin) => plugin.enabled,
  ).length;
  const settingsEditor = usePluginSettingsEditor({
    organizationId,
    plugins: catalog.all,
    runAction,
    updatingActionId,
  });

  const activePluginActionId = pluginActionConfirmation
    ? `${pluginActionConfirmation.plugin.key}:${pluginActionConfirmation.intent}`
    : null;
  const isPluginActionSubmitting =
    Boolean(activePluginActionId) && updatingActionId === activePluginActionId;

  const handleTogglePlugin = (
    plugin: OrganizationPluginAdminSetting,
    enabled: boolean,
  ) => {
    if (!getPluginStatus(plugin).canToggle || enabled === plugin.enabled)
      return;
    return runAction(
      `${plugin.key}:toggle`,
      () =>
        setOrganizationPluginInstallState({
          organizationId,
          pluginKey: plugin.key,
          enabled,
        }),
      () => toast.success(`${plugin.name} ${enabled ? "enabled" : "disabled"}`),
    );
  };

  const handleRequestPluginAction = (
    plugin: OrganizationPluginAdminSetting,
    intent: PluginActionIntent,
  ) => {
    setInstallConsentChecked(false);
    setPluginActionConfirmation({ plugin, intent });
  };

  const handleRequestDataDeletion = (
    plugin: OrganizationPluginAdminSetting,
  ) => {
    setPluginPendingDataDeletion(plugin);
  };

  const handleConfirmPluginAction = async () => {
    if (!pluginActionConfirmation) {
      return;
    }

    if (
      pluginActionConfirmation.intent === "install" &&
      !installConsentChecked
    ) {
      toast.error("Please confirm plugin data access before installing.");
      return;
    }

    const {
      intent,
      plugin: { key: pluginKey, name: pluginName },
    } = pluginActionConfirmation;
    const status = getPluginStatus(pluginActionConfirmation.plugin);
    if (intent === "install" ? !status.canInstall : !status.canUninstall)
      return;
    const close = () => {
      setPluginActionConfirmation(null);
      setInstallConsentChecked(false);
    };
    await runAction(
      `${pluginKey}:${intent}`,
      () =>
        intent === "install"
          ? setOrganizationPluginInstallState({
              organizationId,
              pluginKey,
              enabled: true,
            })
          : uninstallOrganizationPlugin({ organizationId, pluginKey }),
      (response) => {
        if (intent === "install") {
          toast.success(`${pluginName} installed successfully`);
        } else if (response.changed === false) {
          toast.success(`${pluginName} was already uninstalled`, {
            description: response.message,
          });
        } else {
          toast.success(`${pluginName} uninstalled`, {
            description: response.message,
          });
        }
        close();
      },
      close,
    );
  };

  const handleUpdatePlugin = (pluginKey: string) => {
    const plugin = catalog.installed.find((entry) => entry.key === pluginKey);
    if (!plugin || !getPluginStatus(plugin).canUpdate) return;
    return runAction(
      `${pluginKey}:update`,
      () => updateOrganizationPluginToLatest({ organizationId, pluginKey }),
      () => toast.success(`${plugin.name} updated`),
    );
  };

  const handleApplicationRuntime = async (
    plugin: OrganizationPluginAdminSetting,
    enabled: boolean,
  ) => {
    if (
      !plugin.applicationRuntime ||
      (enabled && !getPluginStatus(plugin).canEnableApplication)
    )
      return;
    const targetVersion = enabled
      ? plugin.applicationRuntime?.availableVersion
      : undefined;
    const requestKey = [
      organizationId,
      plugin.key,
      enabled ? "application" : "embedded",
      targetVersion ?? "none",
      plugin.applicationRuntime?.enabled ? "enabled" : "disabled",
      plugin.applicationRuntime?.selectedVersion ?? "none",
    ].join(":");
    const requestId =
      applicationRuntimeRequestIds.current.get(requestKey) ??
      crypto.randomUUID();
    applicationRuntimeRequestIds.current.set(requestKey, requestId);
    await runAction(
      `${plugin.key}:application-runtime`,
      () =>
        setOrganizationPluginApplicationRuntime({
          organizationId,
          pluginKey: plugin.key,
          enabled,
          targetVersion,
          expectedEnabled: plugin.applicationRuntime?.enabled === true,
          expectedVersion:
            plugin.applicationRuntime?.selectedVersion ?? undefined,
          requestId,
        }),
      () => {
        applicationRuntimeRequestIds.current.delete(requestKey);
        toast.success(
          enabled
            ? `Application ${targetVersion} selected`
            : `Embedded ${plugin.installedVersion || plugin.latestVersion} selected`,
        );
      },
    );
  };

  const rowActions: PluginRowActions = {
    updatingActionId: updatingActionId ?? (loading ? "refreshing" : null),
    onToggle: (plugin, enabled) => {
      void handleTogglePlugin(plugin, enabled);
    },
    onRequestAction: handleRequestPluginAction,
    onRequestDataDeletion: handleRequestDataDeletion,
    onUpdate: (pluginKey) => {
      void handleUpdatePlugin(pluginKey);
    },
    handleApplicationRuntime: (plugin, enabled) => {
      void handleApplicationRuntime(plugin, enabled);
    },
    onConfigure: settingsEditor.handleOpenSettingsEditor,
  };

  return (
    <>
      <SettingsSection
        id="organization-plugins"
        title="Organization plugins"
        description="Review access, adjust settings and manage updates for your group."
        footerHint={
          <>
            Need a custom workflow?{" "}
            <a
              href="mailto:contact@lets-assist.com?subject=Organization%20plugin%20request"
              className="hover:text-foreground underline underline-offset-4"
            >
              Ask about a plugin
            </a>
          </>
        }
        footer={
          result && !result.error && catalog.all.length > 0 ? (
            <Button
              type="button"
              onClick={() => setMarketplaceOpen(true)}
              disabled={loading || updatingActionId !== null}
            >
              <Store data-icon="inline-start" />
              Open plugin marketplace
            </Button>
          ) : null
        }
      >
        {loading && !result ? (
          <div
            className="grid gap-2"
            role="status"
            aria-label="Loading plugin settings"
          >
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : null}

        {result?.error ? (
          <Alert variant="destructive">
            <AlertTitle>Unable to load plugins</AlertTitle>
            <AlertDescription>
              {result.error}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading}
                onClick={() => void loadSettings()}
              >
                {loading ? "Loading…" : "Try again"}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {result?.warning ? (
          <Alert variant="warning">
            <AlertTitle>Plugin platform notice</AlertTitle>
            <AlertDescription>{result.warning}</AlertDescription>
          </Alert>
        ) : null}

        {result &&
          !result.error &&
          !result.warning &&
          !catalog.installed.length && (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Puzzle />
                </EmptyMedia>
                <EmptyTitle>
                  {catalog.all.length
                    ? "No plugins installed"
                    : "No plugins available for this group"}
                </EmptyTitle>
                <EmptyDescription>
                  {catalog.available.length
                    ? `${catalog.available.length} plugin${catalog.available.length === 1 ? " is" : "s are"} ready to install. Review permissions in the marketplace.`
                    : catalog.unavailable.length
                      ? "Open the marketplace to see what each plugin needs before it can be installed."
                      : "You can already invite members, run projects and track hours. Plugins add features tailored to a specific organization."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        {result && !result.error && catalog.installed.length > 0 && (
          <>
            <p role="status" className="text-muted-foreground text-sm">
              {loading ? (
                "Refreshing plugin settings…"
              ) : (
                <>
                  {catalog.installed.length} installed · {enabledCount} enabled
                  · {catalog.updates.length} with updates
                </>
              )}
            </p>
            <ItemGroup className="gap-3">
              {catalog.installed.map((plugin) => (
                <InstalledPluginRow
                  key={plugin.key}
                  plugin={plugin}
                  actions={rowActions}
                />
              ))}
            </ItemGroup>
          </>
        )}
      </SettingsSection>

      <OrganizationPluginMarketplaceDialog
        open={marketplaceOpen && !result?.error}
        onOpenChange={setMarketplaceOpen}
        plugins={catalog.all}
        actions={rowActions}
      />

      <OrganizationPluginActionDialog
        confirmation={pluginActionConfirmation}
        installConsentChecked={installConsentChecked}
        onInstallConsentChange={setInstallConsentChecked}
        submitting={isPluginActionSubmitting}
        onClose={() => {
          setPluginActionConfirmation(null);
          setInstallConsentChecked(false);
        }}
        onConfirm={() => {
          void handleConfirmPluginAction();
        }}
      />

      <OrganizationPluginConfigDialog editor={settingsEditor} />

      <PluginPermanentDeletionDialog
        organizationId={organizationId}
        organizationName={organizationName}
        plugin={pluginPendingDataDeletion}
        onClose={() => setPluginPendingDataDeletion(null)}
        onDeleted={() => {
          setPluginPendingDataDeletion(null);
          void loadSettings();
        }}
      />
    </>
  );
}
