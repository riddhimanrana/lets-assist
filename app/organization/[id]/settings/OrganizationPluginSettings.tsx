"use client";

import { Puzzle, Store } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  getOrganizationPluginSettings,
  setOrganizationPluginApplicationRuntime,
  setOrganizationPluginInstallState,
  uninstallOrganizationPlugin,
  updateOrganizationPluginToLatest,
  type OrganizationPluginSettingsResult,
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
import { usePluginSettingsEditor } from "./usePluginSettingsEditor";

type OrganizationPluginSettingsProps = {
  organizationId: string;
  organizationName: string;
};

export default function OrganizationPluginSettings({
  organizationId,
  organizationName,
}: OrganizationPluginSettingsProps) {
  const applicationRuntimeRequestIds = useRef(new Map<string, string>());
  const [result, setResult] = useState<OrganizationPluginSettingsResult | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const readId = useRef(0);
  const changePending = useRef(false);
  const [updatingActionId, setUpdatingActionId] = useState<string | null>(null);
  const [marketplaceOpen, setMarketplaceOpen] = useState(false);
  const [pluginActionConfirmation, setPluginActionConfirmation] =
    useState<PluginActionConfirmation>(null);
  const [installConsentChecked, setInstallConsentChecked] = useState(false);
  const [pluginPendingDataDeletion, setPluginPendingDataDeletion] =
    useState<OrganizationPluginAdminSetting | null>(null);

  const loadSettings = useCallback(async () => {
    const request = ++readId.current;
    setLoading(true);
    let next: OrganizationPluginSettingsResult;
    try {
      next = await getOrganizationPluginSettings(organizationId);
    } catch {
      next = {
        plugins: [],
        error: "We could not load the current plugin settings.",
      };
    }
    if (request !== readId.current) return;
    setResult(next);
    if (next.error) setMarketplaceOpen(false);
    setLoading(false);
    return next;
  }, [organizationId]);

  useEffect(() => {
    void loadSettings();
    return () => {
      readId.current++;
    };
  }, [loadSettings]);

  const plugins = useMemo(
    () => (result?.error ? [] : (result?.plugins ?? [])),
    [result],
  );
  const enabledCount = useMemo(
    () => plugins.filter((plugin) => plugin.enabled).length,
    [plugins],
  );
  const installedCount = useMemo(
    () => plugins.filter((plugin) => plugin.installed).length,
    [plugins],
  );
  const updateCount = useMemo(
    () =>
      plugins.filter(
        (plugin) =>
          plugin.installed &&
          (plugin.updateAvailable || plugin.forceUpdateRequired),
      ).length,
    [plugins],
  );

  const settingsEditor = usePluginSettingsEditor({
    organizationId,
    plugins,
    loadSettings: async () => {
      await loadSettings();
    },
  });
  const installedPluginList = useMemo(
    () => plugins.filter((plugin) => plugin.installed),
    [plugins],
  );

  const activePluginActionId = pluginActionConfirmation
    ? `${pluginActionConfirmation.plugin.key}:${pluginActionConfirmation.intent}`
    : null;
  const isPluginActionSubmitting =
    Boolean(activePluginActionId) && updatingActionId === activePluginActionId;

  const handlePluginChange = async (
    pluginKey: string,
    change: { kind: "toggle"; enabled: boolean } | { kind: "update" },
  ) => {
    if (
      changePending.current ||
      loading ||
      updatingActionId ||
      !result ||
      result.error
    )
      return;
    const request = readId.current;
    changePending.current = true;
    setUpdatingActionId(`${pluginKey}:${change.kind}`);
    try {
      const response =
        change.kind === "toggle"
          ? await setOrganizationPluginInstallState({
              organizationId,
              pluginKey,
              enabled: change.enabled,
            })
          : await updateOrganizationPluginToLatest({
              organizationId,
              pluginKey,
            });
      if (request !== readId.current) return;
      if (!response.success) {
        toast.error(response.error || "Could not update the plugin.");
        return;
      }

      const current = await loadSettings();
      if (!current) return;
      const plugin = current.plugins.find((item) => item.key === pluginKey);
      if (
        current.error ||
        !plugin?.installed ||
        (change.kind === "toggle"
          ? plugin.enabled !== change.enabled
          : !plugin.installedVersion ||
            plugin.installedVersion !== plugin.latestVersion)
      ) {
        toast.error(
          "We could not verify the change. Check the current plugin settings before trying again.",
        );
        return;
      }
      toast.success(
        change.kind === "update"
          ? "Plugin updated to latest version"
          : change.enabled
            ? "Plugin enabled"
            : "Plugin disabled",
      );
    } catch {
      if (request !== readId.current) return;
      // A lost response can follow a committed change. Discard stale controls
      // and repeat only the read, never the mutation.
      setMarketplaceOpen(false);
      setResult(null);
      toast.error(
        "We could not confirm the change. Check the refreshed plugin settings before trying again.",
      );
      await loadSettings();
    } finally {
      changePending.current = false;
      setUpdatingActionId(null);
    }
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
    const actionId = `${pluginKey}:${intent}`;
    setUpdatingActionId(actionId);

    try {
      const response: {
        success: boolean;
        error?: string;
        message?: string;
        changed?: boolean;
      } =
        intent === "install"
          ? await setOrganizationPluginInstallState({
              organizationId,
              pluginKey,
              enabled: true,
            })
          : await uninstallOrganizationPlugin({
              organizationId,
              pluginKey,
            });

      if (!response.success) {
        toast.error(
          response.error || "Something went wrong — please try again.",
        );
        return;
      }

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

      setPluginActionConfirmation(null);
      setInstallConsentChecked(false);
      await loadSettings();
    } catch {
      toast.error("Connection error — please try again.");
    } finally {
      setUpdatingActionId(null);
    }
  };

  const handleApplicationRuntime = async (
    plugin: OrganizationPluginAdminSetting,
    enabled: boolean,
  ) => {
    setUpdatingActionId(`${plugin.key}:application-runtime`);
    const targetVersion = enabled
      ? plugin.applicationRuntime?.availableVersion
      : undefined;
    const requestKey = [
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
    try {
      const response = await setOrganizationPluginApplicationRuntime({
        organizationId,
        pluginKey: plugin.key,
        enabled,
        targetVersion,
        expectedEnabled: plugin.applicationRuntime?.enabled === true,
        expectedVersion:
          plugin.applicationRuntime?.selectedVersion ?? undefined,
        requestId,
      });

      if (!response.success) {
        toast.error(response.error || "Failed to change the plugin runtime");
        return;
      }

      applicationRuntimeRequestIds.current.delete(requestKey);

      toast.success(
        enabled
          ? `Application ${targetVersion} enabled`
          : `Embedded ${plugin.installedVersion || plugin.latestVersion} restored`,
      );
      await loadSettings();
    } catch {
      toast.error("Connection error. Retry the same change safely.");
    } finally {
      setUpdatingActionId(null);
    }
  };

  const rowActions: PluginRowActions = {
    updatingActionId,
    onToggle: (plugin, enabled) => {
      void handlePluginChange(plugin.key, { kind: "toggle", enabled });
    },
    onRequestAction: (plugin, intent) => {
      if (!changePending.current) handleRequestPluginAction(plugin, intent);
    },
    onRequestDataDeletion: (plugin) => {
      if (!changePending.current) handleRequestDataDeletion(plugin);
    },
    onUpdate: (pluginKey) => {
      void handlePluginChange(pluginKey, { kind: "update" });
    },
    handleApplicationRuntime: (plugin, enabled) => {
      if (!changePending.current)
        void handleApplicationRuntime(plugin, enabled);
    },
    onConfigure: (plugin) => {
      if (!changePending.current)
        settingsEditor.handleOpenSettingsEditor(plugin);
    },
  };

  return (
    <>
      <SettingsSection
        id="organization-plugins"
        title="Organization plugins"
        description={
          <>
            Manage installed plugins. Embedded updates become available after a
            platform release.{" "}
            <Link
              href={`/organization/${organizationId}/billing#plugin-prices`}
              prefetch={false}
              className="underline underline-offset-4"
            >
              Review plugin prices
            </Link>
          </>
        }
        footerHint={
          <>
            Want something custom? Email{" "}
            <a
              href="mailto:contact@lets-assist.com"
              className="hover:text-foreground underline underline-offset-4"
            >
              contact@lets-assist.com
            </a>{" "}
            and we can build a plugin for your organization.
          </>
        }
        footer={
          result && !result.error ? (
            <Button
              type="button"
              onClick={() => setMarketplaceOpen(true)}
              disabled={plugins.length === 0 || loading || !!updatingActionId}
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
                aria-busy={loading}
                disabled={loading}
                onClick={() => void loadSettings()}
              >
                {loading ? "Refreshing…" : "Retry loading plugins"}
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

        {result && !result.error ? (
          plugins.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Puzzle />
                </EmptyMedia>
                <EmptyTitle>No plugins yet</EmptyTitle>
                <EmptyDescription>
                  As new plugins are released, they&apos;ll appear here
                  automatically.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : installedPluginList.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Puzzle />
                </EmptyMedia>
                <EmptyTitle>No plugins installed</EmptyTitle>
                <EmptyDescription>
                  {plugins.length} plugin{plugins.length === 1 ? "" : "s"}{" "}
                  available. Open the marketplace to install one.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
              <p className="text-muted-foreground text-sm">
                {installedCount} installed · {enabledCount} enabled ·{" "}
                {updateCount} update{updateCount === 1 ? "" : "s"} pending ·{" "}
                {plugins.length} in the marketplace
              </p>
              <ItemGroup className="gap-3">
                {installedPluginList.map((plugin) => (
                  <InstalledPluginRow
                    key={plugin.key}
                    plugin={plugin}
                    actions={rowActions}
                  />
                ))}
              </ItemGroup>
            </>
          )
        ) : null}
      </SettingsSection>

      <OrganizationPluginMarketplaceDialog
        open={marketplaceOpen}
        onOpenChange={setMarketplaceOpen}
        plugins={plugins}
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
