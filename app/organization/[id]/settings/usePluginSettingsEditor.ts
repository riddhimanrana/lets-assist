"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { buildPluginConfigFields } from "./plugin-config-fields";
import type { OrganizationPluginAdminSetting } from "@/types";

import type { PluginMutation } from "./useOrganizationPluginSettings";
import { updateOrganizationPluginConfiguration } from "./actions";
import {
  isPlainRecord,
  stringifyConfig,
  type SettingsEditorMode,
} from "./organization-plugin-helpers";

/**
 * State and handlers for the per-plugin configuration editor: which plugin is
 * open, the guided and JSON drafts, and saving them.
 */
export function usePluginSettingsEditor({
  organizationId,
  plugins,
  runAction,
  updatingActionId,
}: {
  organizationId: string;
  plugins: OrganizationPluginAdminSetting[];
  runAction: PluginMutation;
  updatingActionId: string | null;
}) {
  const [settingsPluginKey, setSettingsPluginKey] = useState<string | null>(
    null,
  );
  const [settingsEditorMode, setSettingsEditorMode] =
    useState<SettingsEditorMode>("json");
  const [settingsValues, setSettingsValues] = useState<Record<string, unknown>>(
    {},
  );
  const [settingsJson, setSettingsJson] = useState("{}");
  const settingsSaving = updatingActionId === `${settingsPluginKey}:configure`;

  const activeSettingsPlugin = useMemo(
    () => plugins.find((plugin) => plugin.key === settingsPluginKey) ?? null,
    [plugins, settingsPluginKey],
  );

  const configFields = useMemo(
    () => buildPluginConfigFields(activeSettingsPlugin?.configSchema),
    [activeSettingsPlugin],
  );

  const guidedFields = useMemo(
    () => configFields.filter((field) => field.kind !== "unsupported"),
    [configFields],
  );
  const unsupportedFieldCount = useMemo(
    () => configFields.filter((field) => field.kind === "unsupported").length,
    [configFields],
  );

  useEffect(() => {
    if (settingsPluginKey && settingsEditorMode === "guided") {
      setSettingsJson(stringifyConfig(settingsValues));
    }
  }, [settingsEditorMode, settingsPluginKey, settingsValues]);

  const handleOpenSettingsEditor = (plugin: OrganizationPluginAdminSetting) => {
    if (!plugin.installed) {
      toast.error("Install the plugin before editing its settings");
      return;
    }

    const initialValues = isPlainRecord(plugin.configuration)
      ? plugin.configuration
      : {};

    setSettingsPluginKey(plugin.key);
    setSettingsValues(initialValues);
    setSettingsJson(stringifyConfig(initialValues));
    setSettingsEditorMode(plugin.configSchema ? "guided" : "json");
  };

  const handleCloseSettingsEditor = () => {
    setSettingsPluginKey(null);
    setSettingsValues({});
    setSettingsJson("{}");
    setSettingsEditorMode("json");
  };

  const handleSettingsValueChange = (key: string, value: unknown) => {
    setSettingsValues((previous) => {
      const next = { ...previous };

      if (value === undefined || value === "") {
        delete next[key];
      } else {
        next[key] = value;
      }

      return next;
    });
  };

  const handleSaveSettings = async () => {
    if (!activeSettingsPlugin) {
      return;
    }

    let nextConfiguration: Record<string, unknown>;

    if (settingsEditorMode === "json") {
      const trimmed = settingsJson.trim();

      if (!trimmed) {
        nextConfiguration = {};
      } else {
        try {
          const parsed = JSON.parse(trimmed) as unknown;

          if (!isPlainRecord(parsed)) {
            toast.error("Plugin settings must be a JSON object");
            return;
          }

          nextConfiguration = parsed;
        } catch {
          toast.error("Plugin settings JSON is invalid");
          return;
        }
      }
    } else {
      nextConfiguration = settingsValues;
    }

    await runAction(
      `${activeSettingsPlugin.key}:configure`,
      () =>
        updateOrganizationPluginConfiguration({
          organizationId,
          pluginKey: activeSettingsPlugin.key,
          configurationJson: JSON.stringify(nextConfiguration),
        }),
      (response) => {
        toast.success(response.message || "Plugin settings saved");
        handleCloseSettingsEditor();
      },
    );
  };

  return {
    activeSettingsPlugin,
    settingsEditorMode,
    setSettingsEditorMode,
    settingsValues,
    settingsJson,
    setSettingsJson,
    settingsSaving,
    guidedFields,
    unsupportedFieldCount,
    handleOpenSettingsEditor,
    handleCloseSettingsEditor,
    handleSettingsValueChange,
    handleSaveSettings,
  };
}

export type PluginSettingsEditor = ReturnType<typeof usePluginSettingsEditor>;
