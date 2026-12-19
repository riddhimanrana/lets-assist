import {
  scheduleWindow,
  DEFAULT_PROJECT_TIMEZONE,
} from "@/lib/projects/schedule-time";
import type { Project } from "@/types";
import { getScheduleIdAliases } from "@/lib/projects/hours-publish-key";
import {
  isStrictCalendarDate,
  isStrictClockTime,
} from "@/lib/projects/calendar-fields";
import { getMultiDaySlotDisplayName } from "@/utils/project";

export const QR_EARLY_WINDOW_MS = 2 * 60 * 60 * 1000;
export const QR_PREVIEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type AttendanceScheduleWindow = {
  scheduleId: string;
  startsAt: number;
  endsAt: number;
};

type AttendanceProject = Pick<
  Project,
  "event_type" | "schedule" | "project_timezone"
>;

function attendanceSlots(project: AttendanceProject) {
  const { oneTime, multiDay, sameDayMultiArea } = project.schedule ?? {};
  if (project.event_type === "oneTime" && oneTime) {
    return [{ ...oneTime, scheduleId: "oneTime", name: "Main event" }];
  }
  if (project.event_type === "multiDay" && Array.isArray(multiDay)) {
    if (
      multiDay.some(
        (day) => !Array.isArray(day?.slots) || day.slots.some((slot) => !slot),
      )
    )
      return [];
    return multiDay.flatMap((day, dayIndex) =>
      day.slots.map((slot, slotIndex) => ({
        ...slot,
        date: day.date,
        scheduleId: `${day.date}-${dayIndex}-${slotIndex}`,
        name: getMultiDaySlotDisplayName(slot, slotIndex),
      })),
    );
  }
  if (
    project.event_type === "sameDayMultiArea" &&
    Array.isArray(sameDayMultiArea?.roles)
  ) {
    if (sameDayMultiArea.roles.some((role) => typeof role?.name !== "string"))
      return [];
    return sameDayMultiArea.roles.map((role) => ({
      ...role,
      date: sameDayMultiArea.date,
      scheduleId: role.name,
    }));
  }
  return [];
}

export function listAttendanceScheduleIds(
  project: AttendanceProject,
): string[] {
  return attendanceSlots(project).map((slot) => slot.scheduleId);
}

function resolveSlotWindow(
  slot: ReturnType<typeof attendanceSlots>[number],
  timezone: string,
) {
  const { scheduleId, name, date, startTime, endTime } = slot;
  if (!date || !startTime || !endTime) {
    return null;
  }

  // Attendance challenges accept only the strict stored clock/date format.
  if (
    !isStrictCalendarDate(date) ||
    !isStrictClockTime(startTime) ||
    !isStrictClockTime(endTime)
  )
    return null;
  const window = scheduleWindow(date, startTime, endTime, timezone);
  if (!window) return null;
  const startsAt = window.start.getTime();
  const endsAt = window.end.getTime();
  return { scheduleId, name, date, startTime, endTime, startsAt, endsAt };
}

export function getAttendanceSession(
  project: AttendanceProject,
  incomingScheduleId: string,
) {
  if (!incomingScheduleId.trim() || incomingScheduleId.length > 200)
    return null;
  const slots = attendanceSlots(project);
  // A literal stored name wins over positional role-N aliases, as in attendance SQL.
  let slot = slots.find(
    (candidate) => candidate.scheduleId === incomingScheduleId,
  );
  if (!slot && project.event_type === "sameDayMultiArea") {
    const name = slots.find(
      (_, index) => incomingScheduleId === `role-${index}`,
    )?.scheduleId;
    slot = slots.find((candidate) => candidate.scheduleId === name);
  } else if (!slot) {
    const canonical = getScheduleIdAliases(project, incomingScheduleId)[0];
    slot = slots.find((candidate) => candidate.scheduleId === canonical);
  }
  return slot
    ? resolveSlotWindow(
        slot,
        project.project_timezone || DEFAULT_PROJECT_TIMEZONE,
      )
    : null;
}

export function getAttendanceScheduleWindow(
  project: AttendanceProject,
  scheduleId: string,
): AttendanceScheduleWindow | null {
  const session = getAttendanceSession(project, scheduleId);
  if (!session) return null;
  return {
    scheduleId: session.scheduleId,
    startsAt: session.startsAt,
    endsAt: session.endsAt,
  };
}

export function getQrAvailability(
  window: AttendanceScheduleWindow,
  now: number,
) {
  if (now >= window.endsAt) return "ended";
  if (now >= window.startsAt - QR_EARLY_WINDOW_MS) return "scannable";
  if (now >= window.startsAt - QR_PREVIEW_WINDOW_MS) return "preview";
  return "upcoming";
}

export function listAttendanceSessions(project: AttendanceProject) {
  const timezone = project.project_timezone || DEFAULT_PROJECT_TIMEZONE;
  const seen = new Set<string>();
  return attendanceSlots(project).flatMap((slot) => {
    if (
      !slot.scheduleId.trim() ||
      slot.scheduleId.length > 200 ||
      seen.has(slot.scheduleId)
    )
      return [];
    seen.add(slot.scheduleId);
    const session = resolveSlotWindow(slot, timezone);
    return session ? [session] : [];
  });
}
