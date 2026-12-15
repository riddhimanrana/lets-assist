import { format } from "date-fns";
import type { VolunteerGoalsData } from "@/types";
import { formatCertificateDate } from "@/lib/certificates/project-dates";
import type { DashboardCertificate } from "./dashboard-data";

export function readGoals(
  value: unknown,
): VolunteerGoalsData | null | undefined {
  if (value === null) return null;
  if (
    typeof value !== "object" ||
    !value ||
    !("hours_goal" in value) ||
    !("events_goal" in value)
  )
    return;
  const { hours_goal, events_goal } = value;
  if (
    typeof hours_goal !== "number" ||
    !Number.isFinite(hours_goal) ||
    hours_goal < 0 ||
    typeof events_goal !== "number" ||
    !Number.isSafeInteger(events_goal) ||
    events_goal < 0
  )
    return;
  return { hours_goal, events_goal };
}

// Anchor choices to the academic year even in January. The separate summer
// option preserves the export picker's June through August window.
export function goalPeriods(now: Date) {
  const fall = now.getFullYear() - (now.getMonth() < 7 ? 1 : 0);
  const spring = fall + 1;
  return {
    "current-year": {
      label: `Academic year ${fall}–${spring}`,
      from: `${fall}-08-01`,
      to: `${spring}-07-31`,
    },
    "fall-semester": {
      label: `Fall ${fall}`,
      from: `${fall}-08-01`,
      to: `${fall}-12-31`,
    },
    "spring-semester": {
      label: `Spring ${spring}`,
      from: `${spring}-01-01`,
      to: `${spring}-05-31`,
    },
    "summer-semester": {
      label: `Summer ${spring}`,
      from: `${spring}-06-01`,
      to: `${spring}-08-31`,
    },
  };
}

export function customPeriod(range?: { from?: Date; to?: Date }) {
  if (!range?.from || !range.to) return null;
  return {
    from: format(range.from, "yyyy-MM-dd"),
    to: format(range.to, "yyyy-MM-dd"),
  };
}

type Credit = Pick<
  DashboardCertificate,
  | "type"
  | "event_start"
  | "event_timezone"
  | "projects"
  | "hours"
  | "project_id"
>;

// Match the export's project-local start day. A qualifying project is counted
// once even if it issued several certificates during the selected period.
export function periodProgress(
  certificates: readonly Credit[],
  range: { from: string; to: string },
) {
  let hours = 0;
  const projects = new Set<string>();
  for (const row of certificates) {
    if (row.type !== "platform") continue;
    const day = formatCertificateDate(
      row.event_start,
      row.projects?.project_timezone || row.event_timezone,
    );
    if (day < range.from || day > range.to) continue;
    hours += row.hours;
    if (row.project_id) projects.add(row.project_id);
  }
  return { hours, events: projects.size };
}
