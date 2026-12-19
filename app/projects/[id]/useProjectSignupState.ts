"use client";
import { safeConsole } from "@/lib/safe-console";

import { useCallback, useEffect, useState } from "react";
import type { Project, WaiverDefinitionFull } from "@/types";
import { getProjectWaiver } from "./actions";
import type { SlotData } from "./project-details-types";

/**
 * Per-slot signup state for the viewer: what is left, what they hold, and what
 * was rejected or attended. Also loads the waiver the signup forms need.
 */
export function useProjectSignupState({
  project,
  initialSlotData,
}: {
  project: Project;
  initialSlotData: SlotData;
}) {
  const [loadingStates, setLoadingStates] = useState<Record<string, boolean>>(
    {},
  );
  const [remainingSlots, setRemainingSlots] = useState<Record<string, number>>(
    initialSlotData.remainingSlots,
  );
  const [hasSignedUp, setHasSignedUp] = useState<Record<string, boolean>>(
    initialSlotData.userSignups,
  );
  // Server Action revalidation may replace the capacity and the viewer's
  // signups without remounting this route. Reconcile both in the same render.
  const [serverSlots, setServerSlots] = useState(initialSlotData);
  if (serverSlots !== initialSlotData) {
    setServerSlots(initialSlotData);
    setHasSignedUp(initialSlotData.userSignups);
    setRemainingSlots(initialSlotData.remainingSlots);
  }
  // The server already fetched the complete, viewer-scoped signup set and
  // resolved legacy aliases. An unpaged browser read could erase that state.
  const { rejectedSlots, attendedSlots, pendingSlots } = initialSlotData;
  const [waiverDefinition, setWaiverDefinition] =
    useState<WaiverDefinitionFull | null>(null);
  // The signing dialog must not start until the project's real waiver form is
  // known. A waiver project starts as "loading", never as "ready".
  const [waiverDefinitionStatus, setWaiverDefinitionStatus] = useState<
    "loading" | "ready" | "error"
  >(project.waiver_required ? "loading" : "ready");
  const expectsWaiverDefinition = Boolean(
    (project as { waiver_definition_id?: string | null }).waiver_definition_id,
  );
  const [waiverDefinitionAttempt, setWaiverDefinitionAttempt] = useState(0);
  const retryWaiverDefinition = useCallback(() => {
    setWaiverDefinitionAttempt((attempt) => attempt + 1);
  }, []);

  useEffect(() => {
    if (!project.waiver_required) {
      setWaiverDefinitionStatus("ready");
      return;
    }
    let isMounted = true;
    setWaiverDefinitionStatus("loading");

    const fetchWaiverConfig = async () => {
      try {
        const result = await getProjectWaiver(project.id);
        if (!isMounted) return;

        if (result.error) {
          safeConsole.error("Error fetching waiver config:", result.error);
          setWaiverDefinitionStatus("error");
          return;
        }

        const definition =
          (result.definition as WaiverDefinitionFull | null) ?? null;
        // A project with no saved definition is a valid, loaded answer. One
        // that points at a definition and came back without it is not.
        setWaiverDefinition(definition);
        setWaiverDefinitionStatus(
          expectsWaiverDefinition && !definition ? "error" : "ready",
        );
      } catch (error) {
        safeConsole.error("Error fetching waiver configuration:", error);
        if (isMounted) setWaiverDefinitionStatus("error");
      }
    };

    fetchWaiverConfig();

    return () => {
      isMounted = false;
    };
  }, [
    project.id,
    project.waiver_required,
    expectsWaiverDefinition,
    waiverDefinitionAttempt,
  ]);

  return {
    loadingStates,
    setLoadingStates,
    remainingSlots,
    setRemainingSlots,
    hasSignedUp,
    setHasSignedUp,
    rejectedSlots,
    attendedSlots,
    pendingSlots,
    waiverDefinition,
    waiverDefinitionStatus,
    retryWaiverDefinition,
  };
}
