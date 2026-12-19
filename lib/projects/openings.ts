import { DEFAULT_PROJECT_TIMEZONE } from "@/lib/projects/schedule-time";
import {
  getProjectRemainingSpots,
  type ProjectAvailability,
} from "./availability";
import { buildScheduleReadIndex } from "./schedule-read-index";
import { listProjectShifts, projectShiftWindow } from "./project-shifts";
import type { Project } from "@/types";
type OpeningLookup = ProjectAvailability &
  Pick<
    Project,
    "project_timezone" | "status" | "workflow_status" | "pause_signups"
  > & {
    slots_filled_by_schedule?: Record<string, number>;
  };

/** Compare calendar days as the organizer entered them. Use the project's
 * timezone, including its clock changes, for the actual end of each shift. */
export function findProjectOpenings(
  project: OpeningLookup,
  from: string | undefined,
  to: string | undefined,
  now: Date,
) {
  if (
    project.pause_signups ||
    project.status === "cancelled" ||
    project.status === "completed" ||
    (project.workflow_status && project.workflow_status !== "published")
  )
    return null;

  const shifts = listProjectShifts(project);
  if (!shifts.length) return null;
  const remaining = getProjectRemainingSpots(project);
  if (!(remaining > 0)) return null;
  const filled = new Map<string, number>();
  if (project.slots_filled_by_schedule) {
    const aliases = buildScheduleReadIndex(project);
    for (const [alias, count] of Object.entries(
      project.slots_filled_by_schedule,
    )) {
      const id = aliases.get(alias);
      if (id) filled.set(id, (filled.get(id) ?? 0) + count);
    }
  }

  const timezone = project.project_timezone || DEFAULT_PROJECT_TIMEZONE;
  let spots = 0;
  let first: Date | undefined;
  let last: Date | undefined;
  const days = new Set<string>();
  for (const shift of shifts) {
    if ((from && shift.date < from) || (to && shift.date > to)) continue;
    if (!Number.isSafeInteger(shift.volunteers)) continue;
    const open = shift.volunteers - (filled.get(shift.id) ?? 0);
    if (!(open > 0)) continue;
    const window = projectShiftWindow(shift, timezone);
    if (!window || window.end <= now) continue;
    const { start, end } = window;
    spots += open;
    days.add(shift.date);
    if (!first || start < first) {
      first = start;
      last = end;
    }
  }
  if (!first || !last) return null;
  // Older signups sometimes lack a slot id. Never advertise more spots than
  // the project's authoritative total, even when an alias cannot be resolved.
  return {
    spots: Math.min(remaining, spots),
    start: first,
    end: last,
    days: days.size,
  };
}
