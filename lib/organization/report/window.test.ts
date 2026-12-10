import { describe, expect, test } from "bun:test";

import type { MonthlyHours } from "./types";
import {
  buildMonthlyHoursSeed,
  buildReportFilename,
  fillMonthlyHoursGaps,
  REPORT_ALL_TIME_FROM,
  resolveReportWindow,
} from "./window";

const row = (sortKey: string, total: number): MonthlyHours => ({
  month: sortKey,
  sortKey,
  verified: total,
  pending: 0,
  total,
});

describe("report calendar dates", () => {
  test.each([
    ["2026-03-08T08:00:00.000Z", "2026-03-09T06:59:59.999Z", "2026-03-08"],
    ["2026-11-01T07:00:00.000Z", "2026-11-02T07:59:59.999Z", "2026-11-01"],
  ])(
    "keeps the exact bounds of a Pacific DST day starting at %s",
    (from, to, day) => {
      const range = { from, to, timeZone: "America/Los_Angeles" };
      expect(resolveReportWindow(range).queryRange).toEqual({ from, to });
      expect(buildReportFilename("member-hours", range)).toBe(
        `member-hours-${day}-to-${day}.csv`,
      );
    },
  );

  test("seeds local months when the starting instant falls in the previous UTC year", () => {
    const range = {
      from: "2025-12-31T18:15:00.000Z",
      to: "2026-02-28T18:14:59.999Z",
      timeZone: "Asia/Kathmandu",
    };
    const { monthStart, monthEnd } = resolveReportWindow(range);
    expect(
      buildMonthlyHoursSeed(monthStart, monthEnd).map((row) => row.month),
    ).toEqual(["Jan 2026", "Feb 2026"]);
    expect(buildReportFilename("monthly-summary", range)).toBe(
      "monthly-summary-2026-01-01-to-2026-02-28.csv",
    );
    const monthly = new Map([["2025-12", row("2025-12", 1)]]);
    fillMonthlyHoursGaps(monthly, monthEnd);
    expect([...monthly.keys()]).toEqual(["2025-12", "2026-01", "2026-02"]);
  });

  test("ranges without a time zone keep whole server-local days", () => {
    const range = {
      from: new Date(2026, 0, 31, 14).toISOString(),
      to: new Date(2026, 1, 2, 9).toISOString(),
    };
    expect(resolveReportWindow(range).queryRange).toEqual({
      from: new Date(2026, 0, 31).toISOString(),
      to: new Date(2026, 1, 2, 23, 59, 59, 999).toISOString(),
    });
    expect(buildReportFilename("monthly-summary", range)).toBe(
      "monthly-summary-2026-01-31-to-2026-02-02.csv",
    );
  });

  test("seeds the final empty month after a midnight DST transition on the first", () => {
    const { monthStart, monthEnd } = resolveReportWindow({
      from: "2023-09-01T04:00:00.000Z",
      to: "2023-12-01T02:59:59.999Z",
      timeZone: "America/Asuncion",
    });
    expect(
      buildMonthlyHoursSeed(monthStart, monthEnd).map((row) => row.sortKey),
    ).toEqual(["2023-09", "2023-10", "2023-11"]);
  });
});

describe("open-start report windows", () => {
  test("a bounded range still seeds every month from its start", () => {
    const window = resolveReportWindow({
      from: new Date(2026, 0, 1).toISOString(),
      to: new Date(2026, 2, 31).toISOString(),
    });
    expect(window.monthStart).toEqual(new Date(2026, 0, 1));
    expect(
      buildMonthlyHoursSeed(window.monthStart, window.monthEnd).map(
        (month) => month.sortKey,
      ),
    ).toEqual(["2026-01", "2026-02", "2026-03"]);
  });

  test("an open start seeds only the last month", () => {
    const window = resolveReportWindow({
      from: REPORT_ALL_TIME_FROM,
      to: new Date(2026, 2, 31).toISOString(),
      openStart: true,
    });
    expect(window.monthStart).toEqual(new Date(2026, 2, 1));
    expect(window.monthEnd).toEqual(new Date(2026, 2, 1));
  });

  test("gaps are filled from the first month with hours, and no earlier", () => {
    const monthly = new Map<string, MonthlyHours>([
      ["2026-03", row("2026-03", 0)],
      ["2025-11", row("2025-11", 4)],
      ["2026-01", row("2026-01", 2)],
    ]);
    fillMonthlyHoursGaps(monthly, new Date(2026, 2, 1));

    expect([...monthly.keys()].sort()).toEqual([
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
      "2026-03",
    ]);
    // Months that already had hours keep them.
    expect(monthly.get("2025-11")?.total).toBe(4);
    expect(monthly.get("2026-01")?.total).toBe(2);
    expect(monthly.get("2025-12")?.total).toBe(0);
  });

  test("an empty map stays empty", () => {
    const monthly = new Map<string, MonthlyHours>();
    fillMonthlyHoursGaps(monthly, new Date(2026, 2, 1));
    expect(monthly.size).toBe(0);
  });
});
