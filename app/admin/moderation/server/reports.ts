"use server";
import { safeConsole } from "@/lib/safe-console";

import "server-only";

import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { createNotificationForUser } from "@/services/notifications-server";
import { checkSuperAdmin } from "../../actions";
import { notifyReporterOfReportUpdate } from "./notifications";
import type { ReportsStats } from "../dashboard-types";
import { readAdminQueueSnapshot } from "../../server/queue-snapshot";
import { readModerationPage, type QueuePage } from "./queue-page";
import type { StatisticsReadResult } from "./statistics-read-result";
import type { CanonicalReportStatus } from "../report-status";
import type { ContentReport } from "../dashboard-types";

export async function getContentReports(
  status?: CanonicalReportStatus,
  page = 0,
): Promise<QueuePage<ContentReport>> {
  "use server";
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId)
    return { error: "Unauthorized - Admin access required" };
  return readModerationPage(userId, "reports", status, page);
}

/**
 * Update content report status
 */
export async function updateContentReportStatus(
  id: string,
  status: "pending" | "under_review" | "resolved" | "dismissed",
  resolutionNotes?: string,
) {
  "use server";
  const viewerSupabase = await createClient();
  const supabase = getAdminClient(); // Use service role to bypass RLS

  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) {
    return { error: "Unauthorized - Admin access required" };
  }

  const {
    data: { user },
  } = await viewerSupabase.auth.getUser();

  // First check if the report exists (using service role)
  const { data: existingReports, error: checkError } = await supabase
    .from("content_reports")
    .select("id, reporter_id, reason, content_type, content_id")
    .eq("id", id);

  if (checkError) {
    safeConsole.error("Error checking report:", id, checkError);
    return { error: `Failed to check report: ${checkError.message}` };
  }

  if (!existingReports || existingReports.length === 0) {
    safeConsole.error("Report not found:", id);
    return { error: "Report not found" };
  }

  const { data, error } = await supabase
    .from("content_reports")
    .update({
      status,
      reviewed_by: user?.id,
      reviewed_at:
        status === "resolved" || status === "dismissed"
          ? new Date().toISOString()
          : null,
      resolution_notes: resolutionNotes,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select();

  if (error) {
    safeConsole.error("Error updating content report:", error);
    return { error: error.message };
  }

  if (!data || data.length === 0) {
    safeConsole.error("No data returned after update for report:", id);
    return { error: "Failed to update report" };
  }

  const updatedReport = data[0];
  let notificationWarning: string | undefined;

  if (
    (status === "resolved" || status === "dismissed") &&
    updatedReport?.reporter_id
  ) {
    try {
      const delivery = await notifyReporterOfReportUpdate({
        supabase,
        report: updatedReport,
        status,
        resolutionNotes,
      });
      if (
        delivery.notification !== "created" &&
        delivery.email !== "accepted"
      ) {
        notificationWarning =
          delivery.notification === "skipped" && delivery.email === "skipped"
            ? "Reporter notifications are disabled by their preferences."
            : "The reporter's notification could not be confirmed.";
      }
    } catch {
      notificationWarning =
        "The report was saved, but the reporter's notification could not be confirmed.";
    }
  }

  return {
    data: updatedReport,
    notificationWarning,
    message:
      status === "resolved"
        ? `Case resolved.${notificationWarning ? ` ${notificationWarning}` : ""}`
        : status === "dismissed"
          ? `Case dismissed.${notificationWarning ? ` ${notificationWarning}` : ""}`
          : "Report updated",
  };
}

/**
 * Send feedback to a user regarding their report
 */
type ReportSummary = {
  description?: string | null;
  reason?: string | null;
};

export async function sendReportFeedback(
  reportId: string,
  userId: string | null | undefined,
  message: string,
  status: "resolved" | "investigating" | "dismissed",
  reportSummary?: ReportSummary,
) {
  "use server";
  const viewerSupabase = await createClient();
  const supabase = getAdminClient();

  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) {
    return { error: "Unauthorized - Admin access required" };
  }

  const {
    data: { user },
  } = await viewerSupabase.auth.getUser();

  const resolvedAt = new Date().toISOString();
  const normalizedStatus = status === "investigating" ? "under_review" : status;

  const { data: updateData, error: updateError } = await supabase
    .from("content_reports")
    .update({
      status: normalizedStatus,
      resolution_notes: message,
      reviewed_by: user?.id ?? null,
      reviewed_at: resolvedAt,
      updated_at: resolvedAt,
    })
    .eq("id", reportId)
    .select("id");

  if (updateError) {
    return { error: updateError.message };
  }

  if (!updateData || updateData.length === 0) {
    return { error: "Report not found" };
  }

  if (userId) {
    await createNotificationForUser(
      {
        title: "Update on your report",
        body: message,
        type: "general",
        severity: "info",
        data: {
          modalType: "report-feedback",
          reportId,
          message,
          status: normalizedStatus,
          resolvedAt,
          reportDescription: reportSummary?.description,
          reportReason: reportSummary?.reason,
        },
      },
      userId,
    );
  }

  return { success: true };
}

/**
 * Get content reports statistics
 */
export async function getContentReportsStats(): Promise<
  StatisticsReadResult<ReportsStats>
> {
  "use server";
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId)
    return { error: "Unauthorized - Admin access required" };
  const result = await readAdminQueueSnapshot(userId, "reports");
  if (!result.data) return result;
  const { total, pending, resolved, highPriority, recentWeek } =
    result.data.reports;
  return { data: { total, pending, resolved, highPriority, recentWeek } };
}

export async function getDetailedReportWithContext(reportId: string) {
  "use server";
  const supabase = getAdminClient();
  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) {
    return { error: "Unauthorized - Admin access required", data: undefined };
  }

  try {
    safeConsole.log(
      "Application diagnostic from app/admin/moderation/server/reports",
      `[getDetailedReportWithContext] Fetching report: ${reportId}`,
    );

    // Get the report
    const { data: reportList, error: reportError } = await supabase
      .from("content_reports")
      .select("*")
      .eq("id", reportId);

    safeConsole.log(`[getDetailedReportWithContext] Query result:`, {
      reportList,
      reportError,
      count: reportList?.length,
    });

    if (reportError) {
      safeConsole.error(`[getDetailedReportWithContext] Error:`, reportError);
      return {
        error: `Failed to fetch report: ${reportError.message}`,
        data: undefined,
      };
    }

    if (!reportList || reportList.length === 0) {
      safeConsole.error(
        "Application diagnostic from app/admin/moderation/server/reports",
        `[getDetailedReportWithContext] Report not found with ID: ${reportId}`,
      );
      return { error: "Report not found", data: undefined };
    }

    const report = reportList[0];
    safeConsole.log(`[getDetailedReportWithContext] Found report:`, {
      id: report.id,
      status: report.status,
    });

    // Get reporter profile
    const { data: reporterList } = await supabase
      .from("profiles")
      .select("id, full_name, username, avatar_url")
      .eq("id", report.reporter_id);

    const reporterProfile = reporterList?.[0] || null;

    // Get reviewer profile if reviewed
    const { data: reviewerList } = report.reviewed_by
      ? await supabase
          .from("profiles")
          .select("id, full_name, username")
          .eq("id", report.reviewed_by)
      : { data: null };

    const reviewerProfile = reviewerList?.[0] || null;

    // Get content details based on content_type
    let contentDetails: unknown = null;
    let creatorProfile = null;

    if (report.content_type === "project") {
      const { data: projectList } = await supabase
        .from("projects")
        .select(
          "id, title, description, creator_id, organization_id, status, created_at",
        )
        .eq("id", report.content_id);

      const project = projectList?.[0];
      if (project) {
        contentDetails = project;
        const { data: creatorList } = await supabase
          .from("profiles")
          .select("id, full_name, username, avatar_url")
          .eq("id", project.creator_id);
        creatorProfile = creatorList?.[0] || null;

        // Get organization if exists
        if (project.organization_id) {
          const { data: orgList } = await supabase
            .from("organizations")
            .select("id, name, username, type, verified")
            .eq("id", project.organization_id);
          if (orgList?.[0]) {
            (contentDetails as Record<string, unknown>).organization =
              orgList[0];
          }
        }
      }
    } else if (report.content_type === "organization") {
      const { data: orgList } = await supabase
        .from("organizations")
        .select("id, name, username, description, type, verified, created_by")
        .eq("id", report.content_id);

      const org = orgList?.[0];
      if (org) {
        contentDetails = org;
        const { data: creatorList } = await supabase
          .from("profiles")
          .select("id, full_name, username, avatar_url")
          .eq("id", org.created_by);
        creatorProfile = creatorList?.[0] || null;
      }
    }

    return {
      success: true,
      data: {
        report,
        reporter: reporterProfile,
        reviewer: reviewerProfile,
        content: contentDetails,
        creator: creatorProfile,
      },
    };
  } catch (e) {
    safeConsole.error("Error fetching detailed report:", e);
    return {
      error: `Failed to fetch report: ${e instanceof Error ? e.message : "Unknown error"}`,
      data: undefined,
    };
  }
}
