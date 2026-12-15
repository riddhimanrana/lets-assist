import type { Project } from "@/types";
import { scheduleAliasGroups } from "./hours-publish-key";

/** Read compatibility only: never rewrites saved signup or attendance identity. */
export function buildScheduleReadIndex(
  project: Pick<Project, "event_type" | "schedule">,
): Map<string, string | null> {
  const groups = scheduleAliasGroups(project);
  const index = new Map<string, string | null>();
  // Literal role names take priority over positional aliases, matching
  // attendance SQL. Repeated date-only aliases cannot identify one session.
  const literalNames =
    project.event_type === "sameDayMultiArea"
      ? new Set(groups.map((group) => group[0]))
      : null;
  for (const group of groups) {
    const slot = group[0];
    if (!slot.trim() || slot.length > 200) continue;
    for (const alias of group) {
      if (slot !== alias && literalNames?.has(alias)) continue;
      if (index.has(alias) && index.get(alias) !== slot) index.set(alias, null);
      else index.set(alias, slot);
    }
  }
  return index;
}
