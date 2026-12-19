import type { Project } from "@/types";
import { getAttendanceSession } from "@/lib/attendance/schedule";
import { formatShiftRange } from "./project-shifts";
import { DEFAULT_PROJECT_TIMEZONE } from "./schedule-time";
import { isValidIanaTimezone } from "./schedule-validation";

type GuestSchedule = Pick<
  Project,
  "event_type" | "schedule" | "project_timezone"
>;

/** The email review and the private receipt describe the same local shift. */
export function guestShiftDetails(project: GuestSchedule, scheduleId: string) {
  const timezone =
    project.project_timezone && isValidIanaTimezone(project.project_timezone)
      ? project.project_timezone
      : DEFAULT_PROJECT_TIMEZONE;
  const session = getAttendanceSession(
    { ...project, project_timezone: timezone },
    scheduleId,
  );
  return {
    scheduleLabel: session
      ? [
          session.name,
          formatShiftRange(
            new Date(session.startsAt),
            new Date(session.endsAt),
            timezone,
          ),
        ].join(" · ")
      : "Check the schedule with your organizer",
    endsAt: session?.endsAt ?? null,
  };
}
