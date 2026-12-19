import { TZDate } from "@date-fns/tz";

// Same default as projects.project_timezone and the attendance RPC.
export const DEFAULT_PROJECT_TIMEZONE = "America/Los_Angeles";

export function parseScheduleDateTime(
  dateValue: string,
  timeValue: string,
  timezone: string,
): Date | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue);
  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(timeValue);
  if (!dateMatch || !timeMatch) return null;

  const [, yearValue, monthValue, dayValue] = dateMatch;
  const [, hourValue, minuteValue] = timeMatch;
  const year = Number(yearValue);
  const month = Number(monthValue);
  const day = Number(dayValue);
  const hour = Number(hourValue);
  const minute = Number(minuteValue);

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }

  try {
    const result = new TZDate(year, month - 1, day, hour, minute, 0, timezone);
    if (
      Number.isNaN(result.getTime()) ||
      result.getFullYear() !== year ||
      result.getMonth() !== month - 1 ||
      result.getDate() !== day ||
      result.getHours() !== hour ||
      result.getMinutes() !== minute
    ) {
      return null;
    }

    return result;
  } catch {
    return null;
  }
}

/** Attendance treats an earlier or equal end clock as the following day.
 * Use the same elapsed-day rule for historical overnight records. */
export function scheduleWindow(
  date: string,
  startTime: string,
  endTime: string,
  timezone: string,
) {
  const start = parseScheduleDateTime(date, startTime, timezone);
  const end = parseScheduleDateTime(date, endTime, timezone);
  if (!start || !end) return null;
  return {
    start,
    end: end <= start ? new Date(end.getTime() + 86_400_000) : end,
  };
}
