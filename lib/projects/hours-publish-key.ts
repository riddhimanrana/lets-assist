import type { Project } from "@/types";

type ScheduleShape = {
  multiDay?: Array<{ date?: string; slots?: unknown[] }>;
  sameDayMultiArea?: { roles?: Array<{ name?: string }> };
};

/** Mirrors private.project_hours_publish_key for every supported stored alias. */
export function getPublishStateKey(
  project: Pick<Project, "event_type" | "schedule">,
  scheduleId: string,
): string {
  const schedule = (project.schedule ?? {}) as ScheduleShape;

  if (
    project.event_type === "oneTime" &&
    ["oneTime", "0", "default"].includes(scheduleId)
  ) {
    return "oneTime";
  }

  if (project.event_type === "multiDay" && Array.isArray(schedule.multiDay)) {
    for (const [dayIndex, day] of schedule.multiDay.entries()) {
      if (!day.date || !Array.isArray(day.slots)) continue;
      for (const slotIndex of day.slots.keys()) {
        const canonicalKey = `${day.date}-${slotIndex}`;
        if (
          [
            `${day.date}-${dayIndex}-${slotIndex}`,
            `${dayIndex}-${slotIndex}`,
            canonicalKey,
            `day-${dayIndex}-slot-${slotIndex}`,
          ].includes(scheduleId)
        ) {
          return canonicalKey;
        }
      }
    }
  }

  if (
    project.event_type === "sameDayMultiArea" &&
    Array.isArray(schedule.sameDayMultiArea?.roles)
  ) {
    for (const [roleIndex, role] of schedule.sameDayMultiArea.roles.entries()) {
      if (
        role.name &&
        (scheduleId === role.name || scheduleId === `role-${roleIndex}`)
      ) {
        return role.name;
      }
    }
  }

  return scheduleId;
}

export function scheduleAliasGroups(
  project: Pick<Project, "event_type" | "schedule">,
): string[][] {
  const groups: string[][] = [];
  if (project.event_type === "oneTime" && project.schedule?.oneTime) {
    groups.push(["oneTime", "0", "default"]);
  } else if (
    project.event_type === "multiDay" &&
    Array.isArray(project.schedule?.multiDay)
  ) {
    for (const [dayIndex, day] of (
      project.schedule?.multiDay ?? []
    ).entries()) {
      for (const slotIndex of day.slots.keys()) {
        groups.push([
          `${day.date}-${dayIndex}-${slotIndex}`,
          `${dayIndex}-${slotIndex}`,
          `${day.date}-${slotIndex}`,
          `day-${dayIndex}-slot-${slotIndex}`,
        ]);
      }
    }
  } else if (
    project.event_type === "sameDayMultiArea" &&
    Array.isArray(project.schedule?.sameDayMultiArea?.roles)
  ) {
    for (const [index, role] of (
      project.schedule?.sameDayMultiArea?.roles ?? []
    ).entries()) {
      if (role?.name) groups.push([role.name, `role-${index}`]);
    }
  }
  return groups;
}

export function getScheduleIdAliases(
  project: Pick<Project, "event_type" | "schedule">,
  scheduleId: string,
): string[] {
  if (!scheduleId.trim() || scheduleId.length > 200) return [];
  const groups = scheduleAliasGroups(project);
  const aliases = groups.find((group) => group.includes(scheduleId));
  if (!aliases) return [];
  const key = getPublishStateKey(project, scheduleId);
  return [...new Set(aliases)].filter(
    (alias) => getPublishStateKey(project, alias) === key,
  );
}
