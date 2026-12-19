import type { Project } from "@/types";
import { getProjectTimeline, type ProjectTiming } from "@/utils/project";

export const RECENT_PROJECT_LIMIT = 4;
export const PROJECT_OPENINGS_LIMIT = 100;

export type ProjectOpenings =
  { state: "available"; spots: number } | { state: "full" | "unavailable" };

/** What the organization cards need. The overview omits descriptions too. */
export type OrganizationProject = ProjectTiming &
  Pick<
    Project,
    | "title"
    | "location"
    | "creator_id"
    | "organization_id"
    | "can_be_managed_by_staff"
    | "visibility"
    | "pause_signups"
    | "created_at"
  > & {
    description?: string;
    openings?: ProjectOpenings;
    verification_method?: Project["verification_method"];
  };

export type OrganizationProjectEntry = ReturnType<typeof getProjectTimeline> & {
  project: OrganizationProject;
};

const statusPriority = {
  "in-progress": 0,
  upcoming: 1,
  completed: 2,
  cancelled: 3,
};

export function organizationProjectList(
  projects: readonly OrganizationProject[],
  now = new Date(),
): OrganizationProjectEntry[] {
  return projects
    .map((project) => ({
      project,
      ...getProjectTimeline(project, now),
    }))
    .sort((a, b) => {
      const priority =
        (a.window ? statusPriority[a.status] : 4) -
        (b.window ? statusPriority[b.status] : 4);
      if (priority) return priority;
      if (a.window && b.window) {
        const byTime =
          a.status === "upcoming"
            ? a.window.start.getTime() - b.window.start.getTime()
            : a.status === "in-progress"
              ? a.window.end.getTime() - b.window.end.getTime()
              : b.window.end.getTime() - a.window.end.getTime();
        if (byTime) return byTime;
      }
      return (
        b.project.created_at.localeCompare(a.project.created_at) ||
        a.project.id.localeCompare(b.project.id)
      );
    });
}

export function organizationProjectTime({
  project,
  window,
}: OrganizationProjectEntry): string | null {
  if (!window || window.end < window.start) return null;
  const multiDay = project.event_type === "multiDay";
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: project.project_timezone || "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(!multiDay && {
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }),
  });
  return multiDay
    ? formatter.formatRange(window.start, window.end)
    : formatter.format(window.start);
}

export function organizationProjectNotes(project: OrganizationProject) {
  return [
    project.visibility === "unlisted"
      ? "Unlisted"
      : project.visibility === "organization_only"
        ? "Members only"
        : null,
    project.pause_signups ? "Signups paused" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
