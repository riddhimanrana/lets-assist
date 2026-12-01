import { beforeEach, describe, expect, mock, test } from "bun:test";

import { REPORT_ALL_TIME_FROM } from "@/lib/organization/report/window";
import type { OrganizationReportData } from "@/lib/organization/report/types";

// Only the report period is under test here. The claim, the authority checks
// and the Sheets requests are stand-ins that always succeed; the full run is
// covered in organization-report-sync.test.ts.
mock.module("server-only", () => ({}));
const warnings: string[] = [];
mock.module("@/lib/logger", () => ({
  logError: () => undefined,
  logInfo: () => undefined,
  logWarn: (message: string) => warnings.push(message),
}));
mock.module("./organization-sync-authority", () => ({
  organizationSheetSyncConfigMoved: async () => false,
  prepareOrganizationSheetSyncAuthority: async () => ({
    failure: () => null,
    accessToken: "fixture-token",
    beforeWrite: async () => undefined,
  }),
}));
mock.module("./organization-sync-run", () => ({
  buildOrganizationSheetSyncSnapshot: (
    plan: Record<string, unknown>,
    rows: unknown[][],
  ) => ({ ...plan, rows, value_input_option: "RAW" }),
  claimOrganizationSheetSyncRun: async () => ({
    status: "claimed",
    run: {
      plan: async () => true,
      beginMutation: async () => undefined,
      acknowledgeMutation: async () => undefined,
      finalize: async () => true,
      release: async () => undefined,
      outcomeUnknown: () => false,
    },
  }),
}));
mock.module("@/services/google-sheets-report", () => ({
  inspectSpreadsheet: async () => ({
    ok: true,
    metadata: { tabs: ["Member Hours"] },
  }),
  replaceSpreadsheetReportRanges: async () => ({ success: true }),
}));

type Build = { dateRange: unknown; withLayout: boolean };
let builds: Build[] = [];
const report: OrganizationReportData = {
  metrics: {
    totalVolunteers: 0,
    registeredVolunteers: 0,
    anonymousVolunteers: 0,
    verifiedHours: 0,
    pendingHours: 0,
    totalHours: 0,
    totalProjects: 0,
  },
  volunteers: [],
  monthlyHours: [],
  projects: [],
  updatedAt: "2026-01-01T00:00:00.000Z",
};
mock.module("@/lib/organization/report-service", () => ({
  buildOrganizationReportRowsForSync: async (
    _organizationId: string,
    _reportType: string,
    dateRange?: unknown,
    buildRows?: (data: OrganizationReportData) => unknown[][],
  ) => {
    builds.push({ dateRange, withLayout: Boolean(buildRows) });
    return { rows: buildRows ? buildRows(report) : [["Volunteer Name"]] };
  },
}));

const { runOrganizationSheetSync } = await import("./organization-report-sync");

const counts = {
  eq: () => counts,
  not: () => counts,
  then: (resolve: (value: { count: number; error: null }) => void) =>
    resolve({ count: 1, error: null }),
};
const supabase = {
  from: () => ({ select: () => counts }),
} as unknown as Parameters<typeof runOrganizationSheetSync>[0]["supabase"];

const layout = {
  reportType: "member-hours",
  orientation: "horizontal",
  columns: [{ key: "email", label: "Contact" }],
};

const sync = (layoutConfig: unknown) =>
  runOrganizationSheetSync({
    supabase,
    config: {
      organization_id: "org-1",
      sheet_id: "sheet-1",
      tab_name: "Member Hours",
      range_a1: "A1",
      report_type: "member-hours",
      layout_config: layoutConfig,
      created_by: "owner-1",
      updated_at: "2026-10-11T00:00:00.000Z",
    },
  });

beforeEach(() => {
  builds = [];
  warnings.length = 0;
});

describe("the saved report period reaches the report build", () => {
  test("no saved period builds the default window, as before", async () => {
    expect(await sync(null)).toEqual({ success: true });
    expect(await sync(layout)).toEqual({ success: true });
    expect(builds).toEqual([
      { dateRange: undefined, withLayout: false },
      { dateRange: undefined, withLayout: true },
    ]);
    expect(warnings).toEqual([]);
  });

  test("all time is passed with the saved layout, whether stored as an object or text", async () => {
    const saved = { ...layout, reportPeriod: "all_time" };
    for (const value of [saved, JSON.stringify(saved)]) {
      expect(await sync(value)).toEqual({ success: true });
    }
    expect(builds).toHaveLength(2);
    for (const build of builds) {
      expect(build.withLayout).toBe(true);
      expect(build.dateRange).toMatchObject({
        from: REPORT_ALL_TIME_FROM,
        openStart: true,
      });
    }
    expect(warnings).toEqual([]);
  });

  test("a period saved without a layout uses the default layout and logs no warning", async () => {
    for (const reportPeriod of ["last_24_months", "this_calendar_year"]) {
      expect(await sync({ reportPeriod })).toEqual({ success: true });
    }
    expect(builds.map((build) => build.withLayout)).toEqual([false, false]);
    for (const build of builds) {
      const range = build.dateRange as { from: string; to: string };
      expect(new Date(range.from).getTime()).toBeLessThan(
        new Date(range.to).getTime(),
      );
    }
    expect(warnings).toEqual([]);
  });

  test("an unrecognised period falls back to the default window", async () => {
    expect(await sync({ reportPeriod: "forever" })).toEqual({ success: true });
    expect(builds).toEqual([{ dateRange: undefined, withLayout: false }]);
  });
});
