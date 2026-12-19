import type { DateRange } from "@daypicker/react";
import { addDays, format, startOfDay } from "date-fns";
import { findProjectOpenings } from "@/lib/projects/openings";
import type { ProjectFeedSort, ProjectWithSignups } from "./types";

export const dateShortcuts = ["Today", "This weekend", "Next 7 days"] as const;

export function projectDateShortcut(
  label: (typeof dateShortcuts)[number],
  now = new Date(),
) {
  const today = startOfDay(now);
  if (label === "Today") return { from: today, to: today };
  if (label === "Next 7 days") return { from: today, to: addDays(today, 6) };
  const sunday = addDays(today, (7 - today.getDay()) % 7);
  return {
    from: today.getDay() === 0 ? today : addDays(sunday, -1),
    to: sunday,
  };
}

export function filterAndSortProjects({
  projects,
  dateFilter,
  volunteersSort,
  dateSort,
  now = new Date(),
}: {
  projects: ProjectWithSignups[];
  dateFilter?: DateRange;
  volunteersSort?: ProjectFeedSort;
  dateSort?: ProjectFeedSort;
  now?: Date;
}) {
  const from = dateFilter?.from
    ? format(dateFilter.from, "yyyy-MM-dd")
    : undefined;
  const to = dateFilter?.to ? format(dateFilter.to, "yyyy-MM-dd") : from;
  const results = projects.flatMap((project) => {
    const discovery = findProjectOpenings(project, from, to, now);
    return discovery ? [{ ...project, discovery }] : [];
  });
  if (volunteersSort) {
    const direction = volunteersSort === "desc" ? -1 : 1;
    results.sort((a, b) => direction * (a.discovery.spots - b.discovery.spots));
  } else if (dateSort) {
    const direction = dateSort === "desc" ? -1 : 1;
    results.sort(
      (a, b) =>
        direction * (a.discovery.start.getTime() - b.discovery.start.getTime()),
    );
  }
  return results;
}
