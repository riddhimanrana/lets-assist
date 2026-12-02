import { endOfMonth, startOfMonth, startOfYear, subMonths } from "date-fns";

import { REPORT_ALL_TIME_FROM } from "@/lib/organization/report/window";
import type { ReportDateRange } from "@/lib/organization/report/types";

/**
 * The period a synced spreadsheet covers. It is stored as `reportPeriod` in
 * the sync's `layout_config` JSON, beside the optional custom layout, so it is
 * part of the saved configuration a sync run is claimed against.
 */
export const SHEET_REPORT_PERIODS = [
  "last_12_months",
  "last_24_months",
  "this_calendar_year",
  "all_time",
] as const;

export type SheetReportPeriod = (typeof SHEET_REPORT_PERIODS)[number];

/** A sync saved without a period covers this, as every sync did before. */
export const DEFAULT_SHEET_REPORT_PERIOD: SheetReportPeriod = "last_12_months";

const PERIOD_KEY = "reportPeriod";

export function isSheetReportPeriod(
  value: unknown,
): value is SheetReportPeriod {
  return (
    typeof value === "string" &&
    (SHEET_REPORT_PERIODS as readonly string[]).includes(value)
  );
}

/** The saved JSON as an object, whether it is stored as an object or as text. */
function readSavedObject(
  layoutConfig: unknown,
): Record<string, unknown> | null {
  let value = layoutConfig;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** The saved period. A missing or unrecognised value is the default. */
export function readSheetReportPeriod(
  layoutConfig: unknown,
): SheetReportPeriod {
  const period = readSavedObject(layoutConfig)?.[PERIOD_KEY];
  return isSheetReportPeriod(period) ? period : DEFAULT_SHEET_REPORT_PERIOD;
}

/**
 * The saved custom layout without the period, or null when no layout is
 * saved (including when only a period is).
 */
export function stripSheetReportPeriod(
  layoutConfig: unknown,
): Record<string, unknown> | null {
  const saved = readSavedObject(layoutConfig);
  if (!saved) return null;
  const { [PERIOD_KEY]: _period, ...layout } = saved;
  return Object.keys(layout).length > 0 ? layout : null;
}

/**
 * The JSON to store for a layout and a period. The default period adds no key,
 * so a sync that keeps it is stored exactly as before this option existed.
 */
export function withSheetReportPeriod(
  layoutConfig: unknown,
  period: SheetReportPeriod,
): Record<string, unknown> | null {
  const layout = stripSheetReportPeriod(layoutConfig);
  if (period === DEFAULT_SHEET_REPORT_PERIOD) return layout;
  return { ...layout, [PERIOD_KEY]: period };
}

/**
 * The date range a sync builds its report for. The default period returns no
 * range, so the report service applies its own 12-month window unchanged.
 */
export function resolveSheetReportRange(
  period: SheetReportPeriod,
  now: Date = new Date(),
): ReportDateRange | undefined {
  const to = endOfMonth(now).toISOString();
  switch (period) {
    case "last_12_months":
      return undefined;
    case "last_24_months":
      return { from: startOfMonth(subMonths(now, 23)).toISOString(), to };
    case "this_calendar_year":
      return { from: startOfYear(now).toISOString(), to };
    case "all_time":
      return { from: REPORT_ALL_TIME_FROM, to, openStart: true };
  }
}
