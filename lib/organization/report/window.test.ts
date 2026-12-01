import { describe, expect, test } from "bun:test";

import type { MonthlyHours } from "./types";
import {
  buildMonthlyHoursSeed,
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
