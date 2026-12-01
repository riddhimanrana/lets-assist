import {
  eachMonthOfInterval,
  endOfDay,
  endOfMonth,
  format,
  startOfDay,
  startOfMonth,
  subMonths,
} from "date-fns";

import type { MonthlyHours, ReportDateRange, ReportType } from "./types";

const DEFAULT_REPORT_MONTH_WINDOW = 12;

/**
 * Where an "all time" report starts reading. Earlier than any record the
 * platform can hold; such a range also sets `openStart`, so its monthly rows
 * begin at the first month with hours instead of here.
 */
export const REPORT_ALL_TIME_FROM = "1970-01-01T00:00:00.000Z";

export type ResolvedReportWindow = {
  queryRange: Required<Pick<ReportDateRange, "from" | "to">>;
  monthStart: Date;
  monthEnd: Date;
};

export function resolveReportWindow(
  range?: ReportDateRange,
): ResolvedReportWindow {
  const now = new Date();
  const fallbackFrom = startOfMonth(
    subMonths(now, DEFAULT_REPORT_MONTH_WINDOW - 1),
  );
  const fallbackTo = endOfMonth(now);

  const parsedFrom = range?.from ? new Date(range.from) : fallbackFrom;
  const parsedTo = range?.to ? new Date(range.to) : fallbackTo;
  const safeFrom = Number.isNaN(parsedFrom.getTime())
    ? fallbackFrom
    : parsedFrom;
  const safeTo = Number.isNaN(parsedTo.getTime()) ? fallbackTo : parsedTo;
  const [from, to] =
    safeFrom <= safeTo ? [safeFrom, safeTo] : [safeTo, safeFrom];

  return {
    queryRange: {
      from: startOfDay(from).toISOString(),
      to: endOfDay(to).toISOString(),
    },
    // An open start lists months from its first hours, not from `from`.
    monthStart: range?.openStart ? startOfMonth(to) : startOfMonth(from),
    monthEnd: startOfMonth(to),
  };
}

export function buildMonthlyHoursSeed(
  monthStart: Date,
  monthEnd: Date,
): MonthlyHours[] {
  return eachMonthOfInterval({ start: monthStart, end: monthEnd }).map(
    (monthDate) => ({
      month: format(monthDate, "MMM yyyy"),
      sortKey: format(monthDate, "yyyy-MM"),
      verified: 0,
      pending: 0,
      total: 0,
    }),
  );
}

/**
 * Adds a zero row for every month from the earliest month already listed
 * through `monthEnd`, so an open-start report has no gaps without listing
 * empty months before its first hours.
 */
export function fillMonthlyHoursGaps(
  monthly: Map<string, MonthlyHours>,
  monthEnd: Date,
) {
  const [first] = [...monthly.keys()].sort();
  if (!first) return;
  const [year, month] = first.split("-").map(Number);
  for (const row of buildMonthlyHoursSeed(
    new Date(year, month - 1, 1),
    monthEnd,
  )) {
    if (!monthly.has(row.sortKey)) monthly.set(row.sortKey, row);
  }
}

export function buildReportFilename(
  reportType: ReportType,
  range?: ReportDateRange,
) {
  const today = format(new Date(), "yyyy-MM-dd");
  if (!range?.from || !range?.to) {
    return `${reportType}-lifetime-${today}.csv`;
  }
  const from = format(new Date(range.from), "yyyy-MM-dd");
  const to = format(new Date(range.to), "yyyy-MM-dd");
  return `${reportType}-${from}-to-${to}.csv`;
}
