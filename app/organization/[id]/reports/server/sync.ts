"use server";
import { safeConsole } from "@/lib/safe-console";

import { getAdminClient } from "@/lib/supabase/admin";
import { authorizeGoogleOAuthOrganizationRequest } from "@/lib/auth/google-oauth-authorization";
import { hasGoogleSheetsScopes } from "@/services/calendar";
import {
  createSpreadsheet,
  ensureSpreadsheetTab,
} from "@/services/google-sheets";
import {
  ORGANIZATION_SHEET_SYNC_COLUMNS,
  runOrganizationSheetSync,
  type OrganizationSheetSyncErrorCode,
} from "@/lib/google-sheets/organization-report-sync";
import {
  isSheetReportPeriod,
  readSheetReportPeriod,
  stripSheetReportPeriod,
  withSheetReportPeriod,
  type SheetReportPeriod,
} from "@/lib/google-sheets/report-period";
import type { ReportType } from "../actions";
import { validateLayout, type ReportLayoutConfig } from "../report-layouts";
import {
  assertOrgAccess,
  DEFAULT_RANGE_A1,
  DEFAULT_SYNC_INTERVAL_MINUTES,
  DEFAULT_TAB_NAME,
  getOrganizationSheetsAccessToken,
  getOrganizationSheetsConnection,
  hasConfiguredSheetDestination,
  MIN_SYNC_INTERVAL_MINUTES,
} from "./shared";

export async function createSheetSync(
  organizationId: string,
  reportType: ReportType = "member-hours",
  tabName: string = DEFAULT_TAB_NAME,
  rangeA1: string = DEFAULT_RANGE_A1,
  layoutConfig?: ReportLayoutConfig | null,
): Promise<{ success: boolean; error?: string; sheetUrl?: string }> {
  const access = await assertOrgAccess(organizationId);
  if (access.error || !access.userId) {
    return { success: false, error: access.error ?? undefined };
  }

  if (access.role !== "admin") {
    return { success: false, error: "Admin access required" };
  }

  const connection = await getOrganizationSheetsConnection(
    access.userId,
    organizationId,
  );
  if (!connection) {
    return { success: false, error: "Google connection required" };
  }

  if (!hasGoogleSheetsScopes(connection.granted_scopes)) {
    return {
      success: false,
      error:
        "Google connection needs Sheets access. Reconnect with Sheets permissions.",
    };
  }

  if (layoutConfig) {
    if (layoutConfig.reportType !== reportType) {
      return {
        success: false,
        error: "Layout report type does not match selection.",
      };
    }
    const validation = validateLayout(layoutConfig);
    if (!validation.valid) {
      return {
        success: false,
        error: `Invalid layout: ${validation.errors.join("; ")}`,
      };
    }
  }

  const accessToken = await getOrganizationSheetsAccessToken(
    access.userId,
    organizationId,
  );
  if (!accessToken) {
    return {
      success: false,
      error:
        "Google connection needs Sheets access. Reconnect with Sheets permissions.",
    };
  }

  const serviceSupabase = getAdminClient();
  const { data: orgData } = await serviceSupabase
    .from("organizations")
    .select("name")
    .eq("id", organizationId)
    .single();

  const sheetTitle = orgData?.name
    ? `Let's Assist - ${orgData.name} Reports`
    : "Let's Assist Organization Reports";

  const sheet = await createSpreadsheet(accessToken, sheetTitle, tabName);
  if (!sheet) {
    return { success: false, error: "Failed to create Google Sheet" };
  }

  const { error: upsertError } = await serviceSupabase
    .from("organization_sheet_syncs")
    .upsert(
      {
        organization_id: organizationId,
        created_by: access.userId,
        sheet_id: sheet.sheetId,
        sheet_url: sheet.sheetUrl,
        sheet_title: sheet.sheetTitle,
        tab_name: sheet.tabName,
        range_a1: rangeA1,
        report_type: reportType,
        // A new destination starts with the default period, as it starts with
        // the default interval.
        layout_config: stripSheetReportPeriod(layoutConfig),
        auto_sync: false,
        sync_interval_minutes: DEFAULT_SYNC_INTERVAL_MINUTES,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id" },
    );

  if (upsertError) {
    safeConsole.error("Failed to save sheet sync config:", upsertError);
    return { success: false, error: "Failed to save sheet configuration" };
  }

  const syncResult = await syncSheetNow(organizationId);
  if (!syncResult.success) {
    return {
      success: false,
      error:
        syncResult.error ||
        "Sheet created, but initial sync failed. Please reconnect and try syncing again.",
      sheetUrl: sheet.sheetUrl,
    };
  }

  return { success: true, sheetUrl: sheet.sheetUrl };
}

export async function syncSheetNow(organizationId: string): Promise<{
  success: boolean;
  error?: string;
  /** Lets the cards offer the matching fix, such as choosing the file again. */
  code?: OrganizationSheetSyncErrorCode;
}> {
  const access = await assertOrgAccess(organizationId);
  if (access.error || !access.userId) {
    return { success: false, error: access.error ?? undefined };
  }

  const serviceSupabase = getAdminClient();
  const { data: syncConfig, error: syncError } = await serviceSupabase
    .from("organization_sheet_syncs")
    .select(`${ORGANIZATION_SHEET_SYNC_COLUMNS}, sheet_url`)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (syncError || !syncConfig) {
    return { success: false, error: "Sheet sync not configured" };
  }

  if (!hasConfiguredSheetDestination(syncConfig)) {
    return {
      success: false,
      error: "No sheet destination is configured yet. Complete setup below.",
    };
  }

  if (!syncConfig.created_by) {
    return { success: false, error: "Sheet sync owner not found" };
  }

  const ownerAuthorization = await authorizeGoogleOAuthOrganizationRequest({
    userId: syncConfig.created_by,
    organizationId,
    pluginKey: null,
    purpose: "organization_sheets",
    requestedCapability: null,
  });
  if (!ownerAuthorization.allowed) {
    await serviceSupabase
      .from("organization_sheet_syncs")
      .update({ auto_sync: false, updated_at: new Date().toISOString() })
      .eq("organization_id", organizationId)
      .eq("created_by", syncConfig.created_by)
      .eq("sheet_id", syncConfig.sheet_id)
      .eq("updated_at", syncConfig.updated_at);
    return {
      success: false,
      error: "Sheet sync owner no longer has active organization admin access",
    };
  }

  // The same function the scheduled worker runs, so the saved layout, the
  // range check and the tab check cannot drift between the two paths.
  return runOrganizationSheetSync({
    supabase: serviceSupabase,
    config: syncConfig,
  });
}

// Both edits use updated_at as their version, even if they land in the same millisecond.
function nextSettingsVersion(previous: string) {
  return new Date(Math.max(Date.now(), Date.parse(previous) + 1)).toISOString();
}

export async function updateSheetSyncSettings(
  organizationId: string,
  updates: {
    autoSync?: boolean;
    syncIntervalMinutes?: number;
    reportPeriod?: SheetReportPeriod;
  },
): Promise<{ success: boolean; error?: string }> {
  const access = await assertOrgAccess(organizationId);
  if (access.error || !access.userId) {
    return { success: false, error: access.error ?? undefined };
  }

  if (access.role !== "admin") {
    return { success: false, error: "Admin access required" };
  }

  if (updates.syncIntervalMinutes !== undefined) {
    if (!Number.isInteger(updates.syncIntervalMinutes)) {
      return {
        success: false,
        error: "Sync interval must be a whole number of minutes",
      };
    }

    if (updates.syncIntervalMinutes < MIN_SYNC_INTERVAL_MINUTES) {
      return {
        success: false,
        error: `Sync interval must be at least ${MIN_SYNC_INTERVAL_MINUTES} minutes`,
      };
    }
  }

  // The value arrives from the browser, so its type is not trusted.
  const reportPeriod: unknown = updates.reportPeriod;
  if (reportPeriod !== undefined && !isSheetReportPeriod(reportPeriod)) {
    return { success: false, error: "Choose a report period from the list" };
  }

  const serviceSupabase = getAdminClient();

  const { data: existingSync } = await serviceSupabase
    .from("organization_sheet_syncs")
    .select("organization_id, layout_config, updated_at")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (!existingSync) {
    return { success: false, error: "Sheet sync not configured" };
  }

  const updatePayload: {
    auto_sync?: boolean;
    sync_interval_minutes?: number;
    layout_config?: Record<string, unknown> | null;
    updated_at: string;
  } = {
    updated_at: nextSettingsVersion(existingSync.updated_at),
  };

  if (typeof updates.autoSync === "boolean") {
    updatePayload.auto_sync = updates.autoSync;
  }

  if (updates.syncIntervalMinutes !== undefined) {
    updatePayload.sync_interval_minutes = updates.syncIntervalMinutes;
  }

  // The period shares the layout JSON, so the saved layout is kept as read.
  if (reportPeriod !== undefined) {
    updatePayload.layout_config = withSheetReportPeriod(
      existingSync.layout_config,
      reportPeriod,
    );
  }

  let update = serviceSupabase
    .from("organization_sheet_syncs")
    .update(updatePayload)
    .eq("organization_id", organizationId);
  // A layout saved since the read above is not overwritten with the old one.
  if (reportPeriod !== undefined) {
    update = update.eq("updated_at", existingSync.updated_at);
  }
  const { data: updatedRows, error: updateError } =
    await update.select("organization_id");

  if (updateError) {
    safeConsole.error("Failed to update sheet sync settings:", updateError);
    return { success: false, error: "Failed to update sync settings" };
  }

  if (!updatedRows?.length) {
    return {
      success: false,
      error: "The sheet settings changed while saving. Refresh and try again.",
    };
  }

  return { success: true };
}

export async function updateSheetSyncConfig(
  organizationId: string,
  updates: {
    reportType?: ReportType;
    tabName?: string;
    rangeA1?: string;
    layoutConfig?: ReportLayoutConfig | null;
  },
): Promise<{ success: boolean; error?: string }> {
  const access = await assertOrgAccess(organizationId);
  if (access.error || !access.userId) {
    return { success: false, error: access.error ?? undefined };
  }

  if (access.role !== "admin") {
    return { success: false, error: "Admin access required" };
  }

  const serviceSupabase = getAdminClient();
  const { data: existingSync } = await serviceSupabase
    .from("organization_sheet_syncs")
    .select(
      "organization_id, sheet_id, tab_name, created_by, layout_config, updated_at",
    )
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (!existingSync) {
    return { success: false, error: "Sheet sync not configured" };
  }

  // Validate layout if provided
  if (updates.layoutConfig) {
    if (
      updates.reportType &&
      updates.layoutConfig.reportType !== updates.reportType
    ) {
      return {
        success: false,
        error: "Layout report type does not match selection.",
      };
    }
    const validation = validateLayout(updates.layoutConfig);
    if (!validation.valid) {
      return {
        success: false,
        error: `Invalid layout: ${validation.errors.join("; ")}`,
      };
    }
  }

  // A sync never creates a tab, so a tab an admin names here is created now,
  // while it is still their explicit choice.
  const nextTabName = updates.tabName?.trim();
  if (
    nextTabName &&
    nextTabName !== existingSync.tab_name &&
    existingSync.sheet_id &&
    existingSync.created_by
  ) {
    const ownerToken = await getOrganizationSheetsAccessToken(
      existingSync.created_by,
      organizationId,
      true,
    );
    if (
      ownerToken &&
      !(await ensureSpreadsheetTab(
        ownerToken,
        existingSync.sheet_id,
        nextTabName,
      ))
    ) {
      return {
        success: false,
        error: `Unable to open or create the tab "${nextTabName}". Check that the connected Google account can edit the spreadsheet.`,
      };
    }
  }

  const { data: updatedRows, error: updateError } = await serviceSupabase
    .from("organization_sheet_syncs")
    .update({
      report_type: updates.reportType,
      tab_name: updates.tabName,
      range_a1: updates.rangeA1,
      // A new layout keeps the saved report period.
      layout_config:
        updates.layoutConfig === undefined
          ? undefined
          : withSheetReportPeriod(
              updates.layoutConfig,
              readSheetReportPeriod(existingSync.layout_config),
            ),
      updated_at: nextSettingsVersion(existingSync.updated_at),
    })
    .eq("organization_id", organizationId)
    .eq("updated_at", existingSync.updated_at)
    .select("organization_id");

  if (updateError) {
    safeConsole.error("Failed to update sheet sync config:", updateError);
    return { success: false, error: "Failed to update sheet config" };
  }

  if (!updatedRows?.length)
    return {
      success: false,
      error: "The sheet settings changed while saving. Refresh and try again.",
    };

  return { success: true };
}
