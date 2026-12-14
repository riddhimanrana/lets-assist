"use server";
import { z } from "zod";

import "server-only";

import { getAdminClient } from "@/lib/supabase/admin";
import { createNotificationForUser } from "@/services/notifications-server";
import { checkSuperAdmin } from "../../actions";
import { notifyReporterOfReportUpdate } from "./notifications";
import type { ReportsStats } from "../dashboard-types";
import { readAdminQueueSnapshot } from "../../server/queue-snapshot";
import { readModerationPage, type QueuePage } from "./queue-page";
import type { StatisticsReadResult } from "./statistics-read-result";
import {
  normalizeReportStatus,
  type CanonicalReportStatus,
} from "../report-status";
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

const reportFields =
  "id,reporter_id,reason,description,content_type,content_id,priority,status,reviewed_by,reviewed_at,resolution_notes,created_at,updated_at,resolved_at,ai_metadata,reporter_reference";
const decision = z.object({
  id: z.guid(),
  status: z.enum(["pending", "under_review", "resolved", "dismissed"]),
  notes: z.string().max(10000).optional(),
});

async function saveReview(
  id: string,
  status: string,
  notes?: string,
  feedbackRecipient?: string | null,
) {
  const { isAdmin, userId: actorId } = await checkSuperAdmin();
  if (!isAdmin || !actorId)
    return { error: "Unauthorized - Admin access required" };
  if (!decision.safeParse({ id, status, notes }).success)
    return { error: "Invalid report decision." };
  const supabase = getAdminClient();
  const { data: rows, error: readError } = await supabase
    .from("content_reports")
    .select(reportFields)
    .eq("id", id);
  if (readError) return { error: "Could not load the report." };
  const current = rows?.[0];
  if (!current) return { error: "Report not found" };
  if (feedbackRecipient != null && current.reporter_id !== feedbackRecipient)
    return {
      error: "The reporter has changed or is unavailable. Refresh the report.",
    };

  // A repeated request retains the saved revision and never sends another
  // notification. The revision and raw status both have to survive the write.
  if (
    normalizeReportStatus(current.status) === status &&
    (notes === undefined || current.resolution_notes === notes)
  )
    return { data: current, supabase, changed: false };
  const prior = normalizeReportStatus(current.status);
  if (
    (prior === "resolved" || prior === "dismissed") &&
    (feedbackRecipient === undefined || prior !== status)
  )
    return {
      error: "This case was already closed. Refresh before continuing.",
    };
  const now = new Date().toISOString();
  let write = supabase
    .from("content_reports")
    .update({
      status,
      reviewed_by: actorId,
      reviewed_at:
        feedbackRecipient !== undefined ||
        status === "resolved" ||
        status === "dismissed"
          ? now
          : null,
      resolution_notes: notes,
      updated_at: now,
    })
    .eq("id", id);
  write =
    current.updated_at == null
      ? write.is("updated_at", null)
      : write.eq("updated_at", current.updated_at);
  write =
    current.status == null
      ? write.is("status", null)
      : write.eq("status", current.status);
  if (feedbackRecipient != null)
    write = write.eq("reporter_id", feedbackRecipient);
  const { data, error } = await write.select(reportFields);
  if (error) return { error: "Could not save the report decision." };
  if (
    data?.length !== 1 ||
    data[0].id !== id ||
    data[0].status !== status ||
    data[0].reviewed_by !== actorId ||
    !data[0].updated_at
  )
    return {
      error: "The report changed. Refresh before making a new decision.",
    };
  return { data: data[0], supabase, changed: true };
}

export async function updateContentReportStatus(
  id: string,
  status: "pending" | "under_review" | "resolved" | "dismissed",
  resolutionNotes?: string,
) {
  "use server";
  const result = await saveReview(id, status, resolutionNotes);
  if (!result.data || !result.supabase)
    return { error: result.error ?? "Unable to save the report." };
  const { data: updatedReport, supabase } = result;
  if (!result.changed)
    return { data: updatedReport, message: "Report already up to date." };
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
  _reportSummary?: ReportSummary,
) {
  "use server";
  if (
    !["resolved", "investigating", "dismissed"].includes(status) ||
    typeof message !== "string" ||
    !message.trim()
  )
    return { error: "Invalid report feedback." };
  const normalizedStatus = status === "investigating" ? "under_review" : status;
  const result = await saveReview(
    reportId,
    normalizedStatus,
    message,
    userId ?? null,
  );
  if (!result.data)
    return { error: result.error ?? "Unable to save feedback." };
  const report = result.data;
  if (!userId || !report.reporter_id || !result.changed)
    return { success: true };
  // The saved report is the only source for both recipient and summary.
  const receipt = await createNotificationForUser(
    {
      title: "Update on your report",
      body: message,
      type: "general",
      severity: "info",
      dedupeKey: `report-feedback:${report.id}:${report.updated_at}`,
      data: {
        modalType: "report-feedback",
        reportId: report.id,
        message,
        status: normalizedStatus,
        resolvedAt: report.reviewed_at,
        reportDescription: report.description,
        reportReason: report.reason,
      },
    },
    report.reporter_id,
  ).catch(() => ({ error: "Notification unavailable" }));
  if ("error" in receipt)
    return {
      success: true,
      notificationWarning:
        "Feedback was saved. Notification delivery is unconfirmed.",
    };
  if (!receipt.success)
    return {
      success: true,
      notificationWarning:
        "Feedback was saved. Reporter notifications are disabled.",
    };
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
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId)
    return { error: "Unauthorized - Admin access required", data: undefined };
  if (!z.guid().safeParse(reportId).success)
    return { error: "Invalid report.", data: undefined };
  try {
    const supabase = getAdminClient();
    const { data: report, error } = await supabase
      .from("content_reports")
      .select(reportFields)
      .eq("id", reportId)
      .maybeSingle();
    if (error) return { error: "Could not load the report.", data: undefined };
    if (!report) return { error: "Report not found", data: undefined };

    const [reporter, reviewer] = await Promise.all([
      report.reporter_id
        ? supabase
            .from("profiles")
            .select("id, full_name, username, avatar_url")
            .eq("id", report.reporter_id)
            .maybeSingle()
        : null,
      report.reviewed_by
        ? supabase
            .from("profiles")
            .select("id, full_name, username")
            .eq("id", report.reviewed_by)
            .maybeSingle()
        : null,
    ]);
    const reporterProfile = reporter?.data ?? null;
    const reviewerProfile = reviewer?.data ?? null;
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
  } catch {
    return { error: "Could not load the report.", data: undefined };
  }
}
