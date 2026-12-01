import {
  inspectAttendanceIntervals,
  type AttendanceInterval,
} from "@/lib/projects/paper-signup/intervals";
import {
  certificateOf,
  creditedMinutes,
  emailOf,
  isHoursReady,
  nameOf,
  savedDraft,
  type AttendanceHoursSignup,
  type HoursWindow,
} from "./useHoursAttendance";

/** Where a volunteer stands, derived only from the attendance already loaded. */
export type HoursRowBucket = "review" | "ready" | "awarded";
export type HoursRowFilter = "all" | HoursRowBucket;

export const HOURS_ROW_FILTERS: ReadonlyArray<{
  value: HoursRowFilter;
  label: string;
}> = [
  { value: "all", label: "All" },
  { value: "review", label: "Needs review" },
  { value: "ready", label: "Ready" },
  { value: "awarded", label: "Awarded" },
];

const BUCKET_ORDER: Record<HoursRowBucket, number> = {
  review: 0,
  ready: 1,
  awarded: 2,
};

export type HoursRosterRow = {
  signup: AttendanceHoursSignup;
  bucket: HoursRowBucket;
  name: string;
  email: string;
  intervals: AttendanceInterval[];
  /** Credited minutes once awarded, otherwise the recorded minutes. */
  minutes: number | null;
  /** A short reason a row needs review, when the times alone do not say. */
  issue: string | null;
};

function reviewIssue(
  intervals: AttendanceInterval[],
  window: HoursWindow | null,
): string | null {
  const inspection = inspectAttendanceIntervals(intervals, window);
  if (!intervals.length) return "No times recorded";
  if (intervals.some((visit) => !visit.checkIn || !visit.checkOut)) return null;
  const [problem] = inspection.problems;
  if (problem?.includes("must end after")) return "Ends before it starts";
  if (problem?.startsWith("Visits overlap")) return "Visits overlap";
  if (problem?.includes("24 hours")) return "Longer than 24 hours";
  if (problem?.includes("one minute")) return "Under one minute";
  if (problem) return "Times need a fix";
  if (inspection.outsideSession) return "Outside the session time";
  return null;
}

export function hoursRowBucket(
  signup: AttendanceHoursSignup,
  window: HoursWindow | null,
): HoursRowBucket {
  if (certificateOf(signup)) return "awarded";
  return isHoursReady(signup, window) ? "ready" : "review";
}

/** Rows for one session, needs-review first, then ready, then awarded, by name. */
export function buildHoursRoster(
  attendees: AttendanceHoursSignup[],
  window: HoursWindow | null,
): HoursRosterRow[] {
  return attendees
    .map((signup) => {
      const bucket = hoursRowBucket(signup, window);
      const { intervals } = savedDraft(signup);
      return {
        signup,
        bucket,
        name: nameOf(signup),
        email: emailOf(signup),
        intervals,
        minutes:
          bucket === "awarded"
            ? creditedMinutes(signup)
            : inspectAttendanceIntervals(intervals).minutes,
        issue: bucket === "review" ? reviewIssue(intervals, window) : null,
      };
    })
    .sort(
      (a, b) =>
        BUCKET_ORDER[a.bucket] - BUCKET_ORDER[b.bucket] ||
        a.name.localeCompare(b.name, "en", { sensitivity: "base" }) ||
        a.signup.id.localeCompare(b.signup.id),
    );
}

export function countHoursRows(
  rows: HoursRosterRow[],
): Record<HoursRowFilter, number> {
  const counts = { all: rows.length, review: 0, ready: 0, awarded: 0 };
  for (const row of rows) counts[row.bucket]++;
  return counts;
}

export function filterHoursRows(
  rows: HoursRosterRow[],
  filter: HoursRowFilter,
): HoursRosterRow[] {
  return filter === "all" ? rows : rows.filter((row) => row.bucket === filter);
}

/** Sessions up to this size render whole; larger ones grow in steps. */
export const HOURS_PAGE_THRESHOLD = 60;
export const HOURS_PAGE_STEP = 50;

export function pageHoursRows<T>(rows: T[], limit: number) {
  const shown =
    rows.length <= HOURS_PAGE_THRESHOLD
      ? rows.length
      : Math.min(rows.length, Math.max(limit, HOURS_PAGE_STEP));
  return {
    rows: rows.slice(0, shown),
    shown,
    total: rows.length,
    nextStep: Math.min(HOURS_PAGE_STEP, rows.length - shown),
  };
}

/**
 * Builds the time formatters once per session. Times on the session's own
 * day show the clock only ("8:53 AM"); any other day adds the date.
 */
export function createVisitTimeFormatter(
  timezone: string,
  sessionStartsAt: number | null,
) {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
  });
  // Date and clock are joined here, because runtimes disagree on the
  // separator ("Oct 2, 8:53 AM" or "Oct 2 at 8:53 AM") and SSR must match.
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
  });
  const sessionDay =
    sessionStartsAt !== null && Number.isFinite(sessionStartsAt)
      ? day.format(sessionStartsAt)
      : null;
  return (iso: string | null): string | null => {
    const time = iso ? Date.parse(iso) : NaN;
    if (!Number.isFinite(time)) return null;
    return day.format(time) === sessionDay
      ? clock.format(time)
      : `${date.format(time)}, ${clock.format(time)}`;
  };
}
export type VisitTimeFormatter = ReturnType<typeof createVisitTimeFormatter>;

/**
 * One line per visit. "Visit N" labels appear only when there is more than
 * one. A lone visit with neither time readable returns no lines, so the row
 * says "No times recorded" once instead of two missing halves.
 */
export function visitLines(
  intervals: AttendanceInterval[],
  format: VisitTimeFormatter,
) {
  const lines = intervals.map((interval, index) => ({
    label: intervals.length > 1 ? `Visit ${index + 1}` : null,
    start: format(interval.checkIn),
    end: format(interval.checkOut),
  }));
  return lines.length === 1 && !lines[0].start && !lines[0].end ? [] : lines;
}
