import { format, parseISO } from "date-fns";
import { listAttendanceSessions } from "@/lib/attendance/schedule";
import { getPublishStateKey } from "@/lib/projects/hours-publish-key";
import type { Project } from "@/types";

export interface UnpublishedSession {
  id: string;
  name: string;
  hoursRemaining: number;
  attendedCount: number;
}

/** Use the same timezone and overnight windows as attendance. */
export function getActiveUnpublishedSessions(
  project: Project,
  attendance: Record<string, number>,
  now: Date,
): UnpublishedSession[] {
  if (!Object.keys(attendance).length) return [];
  const result: UnpublishedSession[] = [];
  for (const session of listAttendanceSessions(project)) {
    const { scheduleId: id, date, startTime, endTime, endsAt } = session;
    const attendedCount = attendance[id];
    const elapsed = now.getTime() - endsAt;
    if (
      !Number.isSafeInteger(attendedCount) ||
      attendedCount < 1 ||
      elapsed <= 0 ||
      elapsed >= 48 * 3600000
    )
      continue;
    if (project.published?.[getPublishStateKey(project, id)]) continue;
    const label = format(parseISO(date), "MMM d");
    const name =
      project.event_type === "oneTime"
        ? `Event on ${label}`
        : `${project.event_type === "multiDay" ? label : id} (${startTime} - ${endTime})`;
    result.push({
      id,
      name,
      attendedCount,
      hoursRemaining: 48 - Math.floor(elapsed / 3600000),
    });
  }
  return result;
}
