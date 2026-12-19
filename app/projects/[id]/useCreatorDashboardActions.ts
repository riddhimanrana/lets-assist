"use client";
import { safeConsole } from "@/lib/safe-console";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Project } from "@/types";
import { cloneProject, updateProjectStatus } from "./actions";

/** Organizer actions that do not navigate: cancel, clone, calendar. */
export function useCreatorDashboardActions({
  project,
  canSyncProjectCalendar,
  onCancelled,
}: {
  project: Project;
  canSyncProjectCalendar: boolean;
  onCancelled: () => void;
}) {
  const router = useRouter();
  const [isCloning, startCloning] = useTransition();
  const setShowCancelDialog = (open: boolean) => {
    if (!open) onCancelled();
  };
  const [isCalendarSynced, setIsCalendarSynced] = useState(
    !!project.creator_calendar_event_id && !!project.creator_synced_at,
  );

  // Auto-sync calendar on page load if user is connected and project isn't synced
  useEffect(() => {
    const autoSyncCalendar = async () => {
      if (!canSyncProjectCalendar) return;

      // Only sync if not already synced
      if (isCalendarSynced) return;

      try {
        // Check if user is connected to Google Calendar
        const response = await fetch("/api/calendar/connection-status");
        const data = await response.json();

        if (data.connected) {
          // Sync project to calendar
          const syncResponse = await fetch("/api/calendar/sync-project", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ project_id: project.id }),
          });

          if (syncResponse.ok) {
            toast.success("Project synced to Google Calendar");
            setIsCalendarSynced(true);
          }
        }
      } catch (error) {
        safeConsole.error("Auto calendar sync failed:", error);
      }
    };

    autoSyncCalendar();
  }, [project.id, isCalendarSynced, canSyncProjectCalendar]);

  const handleCancelProject = async (reason: string) => {
    try {
      const result = await updateProjectStatus(project.id, "cancelled", reason);
      if (result.error) {
        toast.error(result.error);
      } else {
        const notificationStatus = result.cancellationNotifications;
        if (notificationStatus?.enqueued) {
          toast.success("Project cancelled. Email notifications queued.");
          if (notificationStatus.error) {
            toast.warning(notificationStatus.error);
          }
        } else {
          toast.success("Project cancelled successfully.");
          toast.warning(
            notificationStatus?.error ||
              "We couldn’t confirm cancellation emails were queued. Contact volunteers directly.",
          );
        }
        setShowCancelDialog(false);
        router.refresh();
      }
    } catch {
      toast.error("Failed to cancel project");
    }
  };

  const handleClone = () => {
    startCloning(async () => {
      try {
        const result = await cloneProject(project.id);
        if (result.success && result.newProjectId) {
          toast.success("Project cloned successfully as draft!");
          router.push(`/projects/${result.newProjectId}/edit`);
        } else {
          toast.error(result.error || "Failed to clone project");
        }
      } catch {
        toast.error("An unexpected error occurred while cloning.");
      }
    });
  };

  return {
    isCloning,
    isCalendarSynced,
    setIsCalendarSynced,
    handleCancelProject,
    handleClone,
  };
}
