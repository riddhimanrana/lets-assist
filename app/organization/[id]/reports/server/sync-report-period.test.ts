import { beforeEach, describe, expect, mock, test } from "bun:test";

// The settings actions read and write one saved row. Everything else they
// import is a stand-in, so only validation and the stored JSON are tested.
mock.module("server-only", () => ({}));
mock.module("@/lib/safe-console", () => ({
  safeConsole: { error: () => undefined, log: () => undefined },
}));
mock.module("./shared", () => ({
  assertOrgAccess: async () => ({ userId: "admin-1", role: "admin" }),
  DEFAULT_RANGE_A1: "A1",
  DEFAULT_SYNC_INTERVAL_MINUTES: 1440,
  DEFAULT_TAB_NAME: "Member Hours",
  MIN_SYNC_INTERVAL_MINUTES: 60,
  getOrganizationSheetsAccessToken: async () => null,
  getOrganizationSheetsConnection: async () => null,
  hasConfiguredSheetDestination: () => true,
}));
mock.module("@/lib/auth/google-oauth-authorization", () => ({
  authorizeGoogleOAuthOrganizationRequest: async () => ({ allowed: true }),
}));
mock.module("@/services/calendar", () => ({
  hasGoogleSheetsScopes: () => true,
}));
mock.module("@/services/google-sheets", () => ({
  createSpreadsheet: async () => null,
  ensureSpreadsheetTab: async () => true,
}));
mock.module("@/lib/google-sheets/organization-report-sync", () => ({
  ORGANIZATION_SHEET_SYNC_COLUMNS: "organization_id",
  runOrganizationSheetSync: async () => ({ success: true }),
}));

let row: Record<string, unknown>;
let writes: Array<Record<string, unknown>>;
/** Runs between the action's read and its write, like a second admin. */
let beforeWrite: () => void;

function filtered(payload: Record<string, unknown>) {
  const filters: Array<[string, unknown]> = [];
  const apply = () => {
    beforeWrite();
    const matches = filters.every(([column, value]) => row[column] === value);
    if (!matches) return [];
    // Like supabase-js, an undefined value leaves the column alone.
    const defined = Object.fromEntries(
      Object.entries(payload).filter(([, value]) => value !== undefined),
    );
    writes.push(defined);
    Object.assign(row, defined);
    return [{ organization_id: row.organization_id }];
  };
  const query = {
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return query;
    },
    select: async () => ({ data: apply(), error: null }),
    then: (resolve: (value: { error: null }) => void) => {
      apply();
      resolve({ error: null });
    },
  };
  return query;
}

mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { ...row } }) }),
      }),
      update: filtered,
    }),
  }),
}));

const { updateSheetSyncConfig, updateSheetSyncSettings } =
  await import("./sync");

const layout = {
  reportType: "member-hours" as const,
  orientation: "horizontal" as const,
  columns: [{ key: "email" as const, label: "Contact" }],
};

beforeEach(() => {
  row = {
    organization_id: "org-1",
    sheet_id: "sheet-1",
    tab_name: "Member Hours",
    created_by: "admin-1",
    layout_config: null,
    updated_at: "2026-10-11T00:00:00.000Z",
  };
  writes = [];
  beforeWrite = () => undefined;
});

describe("choosing the report period", () => {
  test("refuses a value that is not one of the options, and writes nothing", async () => {
    for (const reportPeriod of ["forever", "", 12, null]) {
      const result = await updateSheetSyncSettings("org-1", {
        reportPeriod: reportPeriod as never,
      });
      expect(result).toEqual({
        success: false,
        error: "Choose a report period from the list",
      });
    }
    expect(writes).toEqual([]);
  });

  test("stores a period beside the saved layout and keeps the layout", async () => {
    row.layout_config = layout;
    expect(
      await updateSheetSyncSettings("org-1", { reportPeriod: "all_time" }),
    ).toEqual({ success: true });
    expect(row.layout_config).toEqual({ ...layout, reportPeriod: "all_time" });
  });

  test("choosing the default again restores the original stored value", async () => {
    row.layout_config = { reportPeriod: "this_calendar_year" };
    await updateSheetSyncSettings("org-1", { reportPeriod: "last_12_months" });
    expect(row.layout_config).toBeNull();

    row.layout_config = { ...layout, reportPeriod: "last_24_months" };
    await updateSheetSyncSettings("org-1", { reportPeriod: "last_12_months" });
    expect(row.layout_config).toEqual(layout);
  });

  test("does not overwrite a layout saved after the settings were read", async () => {
    beforeWrite = () => {
      row.updated_at = "2026-10-11T00:00:01.000Z";
    };
    expect(
      await updateSheetSyncSettings("org-1", { reportPeriod: "all_time" }),
    ).toEqual({
      success: false,
      error: "The sheet settings changed while saving. Refresh and try again.",
    });
    expect(writes).toEqual([]);
  });

  test("an interval change leaves the saved period alone", async () => {
    row.layout_config = { reportPeriod: "all_time" };
    expect(
      await updateSheetSyncSettings("org-1", { syncIntervalMinutes: 360 }),
    ).toEqual({ success: true });
    expect(writes[0]).not.toHaveProperty("layout_config");
    expect(row.layout_config).toEqual({ reportPeriod: "all_time" });
  });

  test("saving a new layout keeps the saved period", async () => {
    row.layout_config = { reportPeriod: "last_24_months" };
    expect(
      await updateSheetSyncConfig("org-1", { layoutConfig: layout }),
    ).toEqual({ success: true });
    expect(row.layout_config).toEqual({
      ...layout,
      reportPeriod: "last_24_months",
    });

    // Clearing the layout keeps the period on its own.
    await updateSheetSyncConfig("org-1", { layoutConfig: null });
    expect(row.layout_config).toEqual({ reportPeriod: "last_24_months" });
  });

  test("immediate successive writes each advance the settings version", async () => {
    const initial = "2099-01-01T00:00:00.000Z";
    row.updated_at = initial;
    expect(
      await updateSheetSyncSettings("org-1", { reportPeriod: "all_time" }),
    ).toEqual({ success: true });
    const afterPeriod = row.updated_at as string;
    expect(Date.parse(afterPeriod)).toBeGreaterThan(Date.parse(initial));
    expect(
      await updateSheetSyncConfig("org-1", { layoutConfig: layout }),
    ).toEqual({ success: true });
    expect(Date.parse(row.updated_at as string)).toBeGreaterThan(
      Date.parse(afterPeriod),
    );
  });

  test("a concurrent period edit survives a stale layout save", async () => {
    row.layout_config = { reportPeriod: "all_time" };
    beforeWrite = () => {
      row.updated_at = "2026-10-11T00:00:01.000Z";
      row.layout_config = { reportPeriod: "last_24_months" };
    };
    expect(
      await updateSheetSyncConfig("org-1", { layoutConfig: layout }),
    ).toEqual({
      success: false,
      error: "The sheet settings changed while saving. Refresh and try again.",
    });
    expect(row.layout_config).toEqual({ reportPeriod: "last_24_months" });
    expect(writes).toEqual([]);
  });

  test("a period sent inside a layout is ignored in favour of the saved one", async () => {
    row.layout_config = { reportPeriod: "this_calendar_year" };
    await updateSheetSyncConfig("org-1", {
      layoutConfig: { ...layout, reportPeriod: "all_time" } as typeof layout,
    });
    expect(row.layout_config).toEqual({
      ...layout,
      reportPeriod: "this_calendar_year",
    });
  });

  test("a change that does not touch the layout leaves it and the period alone", async () => {
    row.layout_config = { ...layout, reportPeriod: "all_time" };
    await updateSheetSyncConfig("org-1", { rangeA1: "B2" });
    expect(writes[0]).not.toHaveProperty("layout_config");
    expect(row.layout_config).toEqual({ ...layout, reportPeriod: "all_time" });
  });
});
