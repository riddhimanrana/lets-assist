import type { Project } from "@/types";
import {
  listAttendanceSessions,
  QR_EARLY_WINDOW_MS,
} from "@/lib/attendance/schedule";

/** Uses the same project-timezone instants as attendance challenges. */
export function getProjectAttendanceAvailability(
  project: Pick<Project, "event_type" | "schedule" | "project_timezone">,
  now: Date = new Date(),
): { isActive: boolean; earliestTime?: string } {
  let earliestStart: number | undefined;
  for (const window of listAttendanceSessions(project)) {
    earliestStart =
      earliestStart === undefined
        ? window.startsAt
        : Math.min(earliestStart, window.startsAt);
  }

  if (earliestStart === undefined) return { isActive: false };
  return {
    isActive: now.getTime() >= earliestStart - QR_EARLY_WINDOW_MS,
    earliestTime: new Date(earliestStart).toISOString(),
  };
}
