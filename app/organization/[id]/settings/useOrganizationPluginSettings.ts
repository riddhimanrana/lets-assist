"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  getOrganizationPluginSettings,
  type OrganizationPluginSettingsResult,
} from "./actions";

type PluginMutationResult = {
  success: boolean;
  changed?: boolean;
  error?: string;
  message?: string;
};

export type PluginMutation = (
  id: string,
  mutate: () => Promise<PluginMutationResult>,
  onSuccess: (result: PluginMutationResult) => void,
  onUnconfirmed?: () => void,
) => Promise<void>;

/** One write at a time, including the authoritative read after it. A lost
 * response triggers a read only. The admin decides whether to try again. */
export function useOrganizationPluginSettings(organizationId: string) {
  const [result, setResult] = useState<OrganizationPluginSettingsResult | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [updatingActionId, setUpdatingActionId] = useState<string | null>(null);
  const pending = useRef(false);
  const latest = useRef(0);
  const mounted = useRef(false);

  const loadSettings = useCallback(async () => {
    if (!mounted.current) return;
    const sequence = ++latest.current;
    setLoading(true);
    try {
      const settings = await getOrganizationPluginSettings(organizationId);
      if (sequence === latest.current) setResult(settings);
    } catch {
      if (sequence === latest.current) {
        setResult({
          plugins: [],
          error: "Check your connection and try loading plugins again.",
        });
      }
    } finally {
      if (sequence === latest.current) setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    mounted.current = true;
    void loadSettings();
    return () => {
      mounted.current = false;
      latest.current++;
    };
  }, [loadSettings]);

  const runAction: PluginMutation = async (
    id,
    mutate,
    onSuccess,
    onUnconfirmed,
  ) => {
    if (
      !mounted.current ||
      pending.current ||
      loading ||
      !result ||
      result.error
    )
      return;
    pending.current = true;
    setUpdatingActionId(id);
    try {
      let response: PluginMutationResult;
      try {
        response = await mutate();
      } catch {
        if (!mounted.current) return;
        onUnconfirmed?.();
        toast.error(
          "Could not confirm the change. Check the refreshed settings before trying again.",
        );
        await loadSettings();
        return;
      }
      if (!mounted.current) return;
      if (!response.success) {
        toast.error(
          response.error ||
            "Could not change this plugin. Check your access and try again.",
        );
        return;
      }
      onSuccess(response);
      await loadSettings();
    } finally {
      pending.current = false;
      if (mounted.current) setUpdatingActionId(null);
    }
  };

  return { result, loading, loadSettings, updatingActionId, runAction };
}
