import { describe, expect, test } from "bun:test";

import {
  REPORT_ALL_TIME_FROM,
  resolveReportWindow,
} from "@/lib/organization/report/window";

import {
  DEFAULT_SHEET_REPORT_PERIOD,
  isSheetReportPeriod,
  readSheetReportPeriod,
  resolveSheetReportRange,
  SHEET_REPORT_PERIODS,
  stripSheetReportPeriod,
  withSheetReportPeriod,
} from "./report-period";

const layout = {
  reportType: "member-hours",
  orientation: "horizontal",
  columns: [{ key: "email", label: "Contact" }],
};

// A fixed clock in the middle of a month, away from any day boundary.
const NOW = new Date(2026, 6, 15, 12, 0, 0);

describe("reading the saved period", () => {
  test("accepts exactly the four options", () => {
    expect(SHEET_REPORT_PERIODS).toEqual([
      "last_12_months",
      "last_24_months",
      "this_calendar_year",
      "all_time",
    ]);
    for (const period of SHEET_REPORT_PERIODS) {
      expect(isSheetReportPeriod(period)).toBe(true);
    }
    for (const value of ["", "lifetime", "ALL_TIME", 12, null, undefined, {}]) {
      expect(isSheetReportPeriod(value)).toBe(false);
    }
  });

  test("a sync saved without a period keeps the 12-month default", () => {
    expect(DEFAULT_SHEET_REPORT_PERIOD).toBe("last_12_months");
    for (const saved of [null, undefined, layout, JSON.stringify(layout)]) {
      expect(readSheetReportPeriod(saved)).toBe("last_12_months");
    }
  });

  test("an unrecognised or unreadable value is the default, not an error", () => {
    for (const saved of [
      { reportPeriod: "forever" },
      { reportPeriod: 24 },
      "{not json",
      ["all_time"],
      "all_time",
    ]) {
      expect(readSheetReportPeriod(saved)).toBe("last_12_months");
    }
  });

  test("reads the period from an object or from text", () => {
    const saved = { ...layout, reportPeriod: "all_time" };
    expect(readSheetReportPeriod(saved)).toBe("all_time");
    expect(readSheetReportPeriod(JSON.stringify(saved))).toBe("all_time");
    expect(readSheetReportPeriod({ reportPeriod: "this_calendar_year" })).toBe(
      "this_calendar_year",
    );
  });
});

describe("storing the period beside the layout", () => {
  test("the layout is returned without the period, and a period alone is no layout", () => {
    expect(
      stripSheetReportPeriod({ ...layout, reportPeriod: "last_24_months" }),
    ).toEqual(layout);
    expect(stripSheetReportPeriod(JSON.stringify(layout))).toEqual(layout);
    expect(stripSheetReportPeriod({ reportPeriod: "all_time" })).toBeNull();
    expect(stripSheetReportPeriod(null)).toBeNull();
    expect(stripSheetReportPeriod("{not json")).toBeNull();
  });

  test("the default period stores the layout exactly as before", () => {
    expect(withSheetReportPeriod(null, "last_12_months")).toBeNull();
    expect(withSheetReportPeriod(layout, "last_12_months")).toEqual(layout);
    expect(
      withSheetReportPeriod(
        { ...layout, reportPeriod: "all_time" },
        "last_12_months",
      ),
    ).toEqual(layout);
  });

  test("another period is added to the layout, or stored on its own", () => {
    expect(withSheetReportPeriod(layout, "all_time")).toEqual({
      ...layout,
      reportPeriod: "all_time",
    });
    expect(withSheetReportPeriod(null, "this_calendar_year")).toEqual({
      reportPeriod: "this_calendar_year",
    });
    // A period carried in on the layout is replaced, not kept.
    expect(
      withSheetReportPeriod(
        { ...layout, reportPeriod: "all_time" },
        "last_24_months",
      ),
    ).toEqual({ ...layout, reportPeriod: "last_24_months" });
  });
});

describe("the report range for each period", () => {
  test("the default passes no range, so the report keeps its own window", () => {
    expect(resolveSheetReportRange("last_12_months", NOW)).toBeUndefined();
  });

  test("each period resolves to its months, through the current month", () => {
    const windowFor = (period: (typeof SHEET_REPORT_PERIODS)[number]) =>
      resolveReportWindow(resolveSheetReportRange(period, NOW));
    const months = (window: ReturnType<typeof resolveReportWindow>) => [
      window.monthStart.getFullYear(),
      window.monthStart.getMonth(),
      window.monthEnd.getFullYear(),
      window.monthEnd.getMonth(),
    ];

    expect(months(windowFor("last_24_months"))).toEqual([2024, 7, 2026, 6]);
    expect(months(windowFor("this_calendar_year"))).toEqual([2026, 0, 2026, 6]);

    const twentyFour = windowFor("last_24_months").queryRange;
    expect(new Date(twentyFour.from)).toEqual(new Date(2024, 7, 1));
    expect(new Date(twentyFour.to)).toEqual(
      new Date(2026, 6, 31, 23, 59, 59, 999),
    );
    expect(new Date(windowFor("this_calendar_year").queryRange.from)).toEqual(
      new Date(2026, 0, 1),
    );
  });

  test("all time reads from the earliest instant without seeding decades of months", () => {
    const range = resolveSheetReportRange("all_time", NOW);
    expect(range).toEqual({
      from: REPORT_ALL_TIME_FROM,
      to: new Date(2026, 6, 31, 23, 59, 59, 999).toISOString(),
      openStart: true,
    });

    const window = resolveReportWindow(range);
    expect(new Date(window.queryRange.from).getTime()).toBeLessThanOrEqual(
      new Date(REPORT_ALL_TIME_FROM).getTime(),
    );
    // Monthly rows start at the current month until hours are found.
    expect(window.monthStart).toEqual(new Date(2026, 6, 1));
    expect(window.monthEnd).toEqual(new Date(2026, 6, 1));
  });
});
