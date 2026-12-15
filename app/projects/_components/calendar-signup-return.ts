// One short-lived, tab-local hint. This can only reopen the dialog. The
// signup action still authorizes the volunteer and checks live availability.
const maxAge = 30 * 60_000;

export function calendarSignupReturn(
  projectId: string,
  userId: string,
  scheduleId: string,
  now = Date.now(),
) {
  return JSON.stringify({ projectId, userId, scheduleId, startedAt: now });
}

export function readCalendarSignupReturn(
  saved: string,
  current: {
    projectId: string;
    userId: string;
    remainingSlots: Record<string, number>;
  },
  now = Date.now(),
): string | null {
  if (saved.length > 2048) return null;
  try {
    const value = JSON.parse(saved);
    if (
      value?.projectId !== current.projectId ||
      value.userId !== current.userId ||
      !Number.isSafeInteger(value.startedAt) ||
      value.startedAt > now ||
      now - value.startedAt > maxAge ||
      typeof value.scheduleId !== "string" ||
      !Object.hasOwn(current.remainingSlots, value.scheduleId) ||
      !(current.remainingSlots[value.scheduleId] > 0)
    )
      return null;
    return value.scheduleId;
  } catch {
    return null;
  }
}
