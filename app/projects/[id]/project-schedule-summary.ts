import { DEFAULT_PROJECT_TIMEZONE } from "@/lib/projects/schedule-time";
import type { Project, Signup } from "@/types";
import { buildScheduleReadIndex } from "@/lib/projects/schedule-read-index";
import {
  listProjectShifts,
  projectShiftWindow,
} from "@/lib/projects/project-shifts";

/** Use the selected shift for confirmation, cancellation and calendar files.
 * A missing or ambiguous id must never silently select the first day. */
export function getScheduleSlotSummary(project: Project, scheduleId: string) {
  const shifts = listProjectShifts(project);
  const canonical = shifts.length
    ? buildScheduleReadIndex(project).get(scheduleId)
    : null;
  const candidates = canonical
    ? shifts.filter((shift) => shift.id === canonical)
    : [];
  const shift = candidates.length === 1 ? candidates[0] : null;
  const zone = project.project_timezone || DEFAULT_PROJECT_TIMEZONE;
  const interval = shift ? projectShiftWindow(shift, zone) : null;
  return {
    date: shift?.date ?? "",
    start_time: shift?.startTime,
    end_time: shift?.endTime,
    project_timezone: zone,
    slot:
      interval && shift
        ? {
            scheduleId: shift.id,
            shiftName:
              typeof shift.name === "string" ? shift.name.trim() : null,
            start: interval.start,
            end: interval.end,
          }
        : null,
  };
}
export type ScheduleSlotSummary = ReturnType<typeof getScheduleSlotSummary>;
export function startsWithinOneDay(start: Date | undefined, now = Date.now()) {
  if (!start) return false;
  const remaining = start.getTime() - now;
  return remaining > 0 && remaining < 86_400_000;
}

/** The displayed slot may alias an older stored id. If more than one live
 * signup fits, offer no mutation until the volunteer can identify their row. */
export function cancellationForShift(
  project: Project,
  scheduleId: string,
  rows: readonly Pick<
    Signup,
    "id" | "status" | "check_in_time" | "schedule_id"
  >[],
) {
  const index = buildScheduleReadIndex(project);
  const canonical = index.get(scheduleId);
  if (!canonical) return null;
  const candidates = rows.filter(
    (row) =>
      index.get(row.schedule_id) === canonical &&
      (row.status === "approved" ||
        row.status === "pending" ||
        row.status === "attended"),
  );
  const match = candidates[0];
  if (
    candidates.length !== 1 ||
    match.status === "attended" ||
    match.check_in_time
  )
    return null;
  return match.id;
}
