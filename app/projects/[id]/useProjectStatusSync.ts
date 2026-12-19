"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Project } from "@/types";
import {
  getProjectStatus,
  isForwardProjectStatusTransition,
} from "@/utils/project";
import { updateProjectStatus } from "./actions";

/** One clock drives the page, the organizer tools and volunteer reminders.
 * Persist only forward transitions. A rejected write needs a fresh read,
 * never a retry from a render or the minute timer. */
export function useProjectStatusSync(
  project: Project,
  canManageProject: boolean,
  renderedAt?: number,
) {
  const router = useRouter();
  const [now, setNow] = useState(() => new Date(renderedAt ?? 0));
  const [pending, startTransition] = useTransition();
  const attempted = useRef<string | null>(null);
  const calculatedStatus = now.getTime()
    ? getProjectStatus(project, now)
    : project.status;

  useEffect(() => {
    const refresh = () => setNow(new Date());
    refresh();
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    if (
      !canManageProject ||
      pending ||
      !isForwardProjectStatusTransition(project.status, calculatedStatus)
    )
      return;
    const key = [project.id, project.status, calculatedStatus].join("/");
    if (attempted.current === key) return;
    attempted.current = key;
    startTransition(async () => {
      const refreshAction = {
        label: "Refresh",
        onClick: () => {
          attempted.current = null;
          router.refresh();
        },
      };
      try {
        const result = await updateProjectStatus(project.id, calculatedStatus);
        if (result.error)
          toast.error(result.error, {
            description:
              "Refresh to check the latest status and your permissions.",
            action: refreshAction,
          });
      } catch {
        toast.error("Couldn’t update the project status.", {
          action: refreshAction,
        });
      }
    });
  }, [
    calculatedStatus,
    canManageProject,
    pending,
    project.id,
    project.status,
    router,
  ]);
  return { calculatedStatus, now };
}
