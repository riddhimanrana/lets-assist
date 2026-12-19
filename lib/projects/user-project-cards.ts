export function isHoursPublished(
  published: unknown,
  scheduleId: unknown,
): boolean {
  if (
    typeof scheduleId !== "string" ||
    scheduleId.length === 0 ||
    scheduleId.trim() !== scheduleId ||
    !published ||
    typeof published !== "object" ||
    Array.isArray(published) ||
    !Object.hasOwn(published, scheduleId)
  )
    return false;
  return (published as Record<string, unknown>)[scheduleId] === true;
}

/** The first entry is the selected shift. Never transfer publication from
 * an earlier signup to the volunteer's next or most recent shift. */
export function deduplicateVolunteerProjectCards<
  TProject extends { id: string },
>(projects: TProject[]): TProject[] {
  const seen = new Set<string>();
  return projects.filter((project) => {
    if (seen.has(project.id)) return false;
    seen.add(project.id);
    return true;
  });
}
