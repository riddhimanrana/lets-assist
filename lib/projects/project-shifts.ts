import { zonedFormatter } from "@/lib/format/zoned-formatter";
import type { Project } from "@/types";
import { DEFAULT_PROJECT_TIMEZONE, scheduleWindow } from "./schedule-time";

export type ProjectShift = {
  name?: string;
  date: string;
  id: string;
  startTime: string;
  endTime: string;
  volunteers: number;
};

export function listProjectShifts(
  project: Pick<Project, "event_type" | "schedule">,
): ProjectShift[] {
  const schedule = project.schedule;
  if (!schedule) return [];
  switch (project.event_type) {
    case "oneTime":
      return schedule.oneTime ? [{ ...schedule.oneTime, id: "oneTime" }] : [];
    case "sameDayMultiArea": {
      const session = schedule.sameDayMultiArea;
      if (
        !session ||
        !Array.isArray(session.roles) ||
        session.roles.some(
          (role) => !role?.name || typeof role.name !== "string",
        )
      )
        return [];
      return session.roles.map((role) => ({
        ...role,
        id: role.name,
        date: session.date,
        startTime: role.startTime || session.overallStart,
        endTime: role.endTime || session.overallEnd,
      }));
    }
    case "multiDay": {
      const days = schedule.multiDay;
      if (
        !Array.isArray(days) ||
        days.some(
          (day) =>
            !Array.isArray(day?.slots) || day.slots.some((slot) => !slot),
        )
      )
        return [];
      return days.flatMap((day, dayIndex) =>
        day.slots.map((slot, index) => ({
          ...slot,
          date: day.date,
          id: `${day.date}-${dayIndex}-${index}`,
        })),
      );
    }
    default:
      return [];
  }
}

export function projectShiftWindow(shift: ProjectShift, timezone: string) {
  return scheduleWindow(shift.date, shift.startTime, shift.endTime, timezone);
}

export function projectShiftSchedule(
  project: Pick<Project, "schedule" | "event_type" | "project_timezone">,
) {
  const timezone = project.project_timezone || DEFAULT_PROJECT_TIMEZONE;
  const rows = listProjectShifts(project);
  const windows = new Map<
    string,
    { start: Date; end: Date; name: string | null }
  >();
  for (const shift of rows) {
    const interval = projectShiftWindow(shift, timezone);
    if (interval)
      windows.set(shift.id, {
        ...interval,
        name: typeof shift.name === "string" ? shift.name.trim() || null : null,
      });
  }
  return { windows, timezone };
}

const startLabel = zonedFormatter("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});
export function formatShiftStart(date: Date, timeZone: string) {
  return startLabel(timeZone).format(date);
}

export function formatShiftRange(start: Date, end: Date, timeZone: string) {
  const clock = startLabel(timeZone);
  const zoneName = (date: Date) =>
    clock.formatToParts(date).find((part) => part.type === "timeZoneName")
      ?.value;
  const startZone = zoneName(start);
  const endZone = zoneName(end);
  if (startZone !== endZone)
    return clock.format(start) + " – " + clock.format(end);
  const range = clock.formatRange(start, end);
  return endZone && !range.includes(endZone) ? range + " " + endZone : range;
}
