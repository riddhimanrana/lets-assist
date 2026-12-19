import type { Project, ProjectStatus, SignupStatus } from "@/types";
import { getProjectTimeline, type ProjectTiming } from "@/utils/project";
import { buildScheduleReadIndex } from "./schedule-read-index";
import { projectShiftSchedule, formatShiftStart } from "./project-shifts";
import { deduplicateVolunteerProjectCards } from "./user-project-cards";

import {
  isVolunteerSessionPublished,
  matchVolunteerCertificate,
  type VolunteerCertificate,
} from "./volunteer-attendance-duration";
type Host = { name: string; logo_url: string | null };
export type ProjectSummary = ProjectTiming &
  Pick<Project, "creator_id" | "title" | "location" | "created_at"> & {
    organization: Host | Host[] | null;
    verification_method?: Project["verification_method"];
    published?: Project["published"];
  };
export type CreatedSummary = ProjectSummary &
  Pick<Project, "recurrence_rule"> & {
    confirmed: { count: number }[] | null;
    pending: { count: number }[] | null;
  };
export type VolunteerSignupRow = {
  id: string;
  schedule_id: string | null;
  status: SignupStatus;
  projects: ProjectSummary | ProjectSummary[] | null;
  certificates?:
    | Pick<
        VolunteerCertificate,
        "project_id" | "schedule_id" | "signup_id" | "type"
      >[]
    | null;
};
export type ProjectHostIdentity = { name: string; logo: string | null };
type SharedCard = {
  id: string;
  title: string;
  location: string;
  host: ProjectHostIdentity | null;
  status: ProjectStatus;
  date: string;
};
export type VolunteerCard = SharedCard & {
  kind: "volunteering";
  signupStatus: SignupStatus;
  areHoursPublished: boolean;
  shiftName: string | null;
  otherShifts: number;
};
export type CreatedCard = SharedCard & {
  kind: "created";
  verification_method?: Project["verification_method"];
  confirmed: number | null;
  pending: number | null;
  workflow: Project["workflow_status"] | null;
  recurrence: string | null;
};
export type PersonalProjectCard = VolunteerCard | CreatedCard;

export function firstJoinedRow<T>(row: T | T[] | null): T | null {
  return (Array.isArray(row) ? row[0] : row) ?? null;
}

function identity(project: ProjectSummary) {
  const organization = firstJoinedRow(project.organization);
  return organization?.name
    ? { name: organization.name, logo: organization.logo_url }
    : null;
}

function priority(status: ProjectStatus) {
  switch (status) {
    case "in-progress":
      return 0;
    case "upcoming":
      return 1;
    case "completed":
      return 2;
    case "cancelled":
      return 3;
  }
}

function compareDates(
  a: { status: ProjectStatus; time: number },
  b: { status: ProjectStatus; time: number },
) {
  const order = priority(a.status) - priority(b.status);
  if (order) return order;
  return a.status === "completed" || a.status === "cancelled"
    ? b.time - a.time
    : a.time - b.time;
}

/** A volunteer follows the shifts they joined. A project can continue for days
 * after a person's last shift. Never guess a different role for an old id. */
export function volunteerProjectCards(
  signups: readonly VolunteerSignupRow[],
  creators: ReadonlyMap<string, ProjectHostIdentity>,
  now: Date,
): VolunteerCard[] {
  const grouped = new Map<
    string,
    { project: ProjectSummary; rows: VolunteerSignupRow[] }
  >();
  for (const row of signups) {
    const project = firstJoinedRow(row.projects);
    if (!project) continue;
    const group = grouped.get(project.id);
    if (group) group.rows.push(row);
    else grouped.set(project.id, { project, rows: [row] });
  }
  const candidates = [];
  for (const { project, rows } of grouped.values()) {
    const { windows, timezone } = projectShiftSchedule(project);
    const aliases = windows.size ? buildScheduleReadIndex(project) : null;
    const fallback = getProjectTimeline(project, now);
    const host = identity(project) ?? creators.get(project.creator_id) ?? null;
    const knownIds = new Set<string>();
    const entries = rows.map((row) => {
      const canonical = row.schedule_id
        ? aliases?.get(row.schedule_id)
        : undefined;
      const interval = canonical ? windows.get(canonical) : null;
      if (canonical && interval) knownIds.add(canonical);
      return { row, interval };
    });
    for (const { row, interval } of entries) {
      const status =
        project.status === "cancelled"
          ? "cancelled"
          : !interval
            ? fallback.status
            : now >= interval.end
              ? "completed"
              : now >= interval.start
                ? "in-progress"
                : "upcoming";
      const card: VolunteerCard = {
        id: project.id,
        kind: "volunteering",
        title: project.title,
        location: project.location,
        host,
        status,
        signupStatus: row.status,
        areHoursPublished:
          !!interval &&
          !!row.schedule_id &&
          isVolunteerSessionPublished(project, row.schedule_id) &&
          !!row.certificates?.some((cert) =>
            matchVolunteerCertificate(
              project,
              { id: row.id, schedule_id: row.schedule_id! },
              cert,
            ),
          ),
        date: interval
          ? formatShiftStart(interval.start, timezone)
          : "Check shift time in project",
        shiftName: interval?.name ?? null,
        otherShifts: Math.max(0, knownIds.size - 1),
      };
      candidates.push({
        ...card,
        known: Boolean(interval),
        time:
          interval?.start.getTime() ?? fallback.window?.start.getTime() ?? 0,
      });
    }
  }
  // Prefer a known shift over an unresolved legacy row within the same project.
  const sorted = candidates.sort(
    (a, b) => Number(b.known) - Number(a.known) || compareDates(a, b),
  );
  return deduplicateVolunteerProjectCards(sorted)
    .sort(compareDates)
    .map(({ time: _time, known: _known, ...card }) => card);
}

function readCount(rows: { count: number }[] | null) {
  const value = rows?.[0]?.count;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

export function createdProjectCards(
  rows: readonly CreatedSummary[],
  now: Date,
  formatRecurrence: (rule: NonNullable<Project["recurrence_rule"]>) => string,
): CreatedCard[] {
  return rows
    .map((project) => {
      const { status, window } = getProjectTimeline(project, now);
      const { windows, timezone } = projectShiftSchedule(project);
      const shifts = [...windows.values()].sort(
        (a, b) => a.start.getTime() - b.start.getTime(),
      );
      const next = shifts.find((shift) => shift.end > now) ?? shifts.at(-1);
      const start = next?.start ?? window?.start;
      const card: CreatedCard = {
        id: project.id,
        kind: "created",
        verification_method: project.verification_method,
        title: project.title,
        location: project.location,
        host: identity(project),
        status,
        workflow: project.workflow_status ?? null,
        date: start ? formatShiftStart(start, timezone) : "Date not set",
        confirmed: readCount(project.confirmed),
        pending: readCount(project.pending),
        recurrence: project.recurrence_rule?.frequency
          ? formatRecurrence(project.recurrence_rule)
          : null,
      };
      return {
        ...card,
        time: start?.getTime() ?? 0,
        created: project.created_at,
      };
    })
    .sort((a, b) => {
      if (a.workflow === "draft" && b.workflow === "draft")
        return b.created.localeCompare(a.created);
      if (a.workflow === "draft" || b.workflow === "draft")
        return a.workflow === "draft" ? -1 : 1;
      return compareDates(a, b);
    })
    .map(({ time: _time, created: _created, ...card }) => card);
}
