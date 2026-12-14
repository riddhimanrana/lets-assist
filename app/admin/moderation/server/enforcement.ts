"use server";

import "server-only";

import { z } from "zod";
import { saveFlagDecision } from "./flag-decision";
import { getAdminClient } from "@/lib/supabase/admin";
import { normalizeReportStatus } from "../report-status";
import { enforceContent } from "./content-decision";
import { checkSuperAdmin } from "../../actions";
import { notifyContentOwnerOfModeration } from "./notifications";

export async function takeFlaggedContentAction(
  flagId: string,
  action: "warn_user" | "remove_content" | "block_content" | "dismiss",
  reason?: string,
) {
  "use server";
  if (
    !["warn_user", "remove_content", "block_content", "dismiss"].includes(
      action,
    ) ||
    (reason !== undefined && typeof reason !== "string")
  )
    return { error: "Invalid flag action." };
  if (action === "block_content" || action === "remove_content")
    return enforceContent("flags", flagId, action, reason);
  const status = action === "dismiss" ? "dismissed" : "confirmed";
  const result = await saveFlagDecision(
    flagId,
    status,
    reason || `Action ${action}`,
  );
  if (!result.data || !result.supabase || !result.userId)
    return { error: result.error ?? "Could not save the flag decision." };
  const { data: flag, supabase } = result;
  if (!result.changed) return { data: flag, unchanged: true };

  if (action === "warn_user") {
    await notifyContentOwnerOfModeration({
      supabase,
      contentType: flag.content_type,
      contentId: flag.content_id,
      action,
      reason: reason || flag.flag_type || "Policy violation",
    });
  }

  return { data: flag };
}

export async function takeModeratorAction(
  reportId: string,
  action:
    | "warn_user"
    | "remove_content"
    | "block_content"
    | "dismiss"
    | "escalate_to_legal",
  reason?: string,
) {
  "use server";
  if (action === "block_content" || action === "remove_content")
    return enforceContent("reports", reportId, action, reason);
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId)
    return { error: "Unauthorized - Admin access required" };
  if (
    !z.guid().safeParse(reportId).success ||
    !["warn_user", "dismiss", "escalate_to_legal"].includes(action) ||
    (reason !== undefined &&
      (typeof reason !== "string" || reason.length > 10000))
  )
    return { error: "Invalid moderation action." };
  const supabase = getAdminClient();

  try {
    // Get the report
    const { data: report, error: reportError } = await supabase
      .from("content_reports")
      .select(
        "id,content_type,content_id,status,resolution_notes,reviewed_at,updated_at",
      )
      .eq("id", reportId)
      .single();

    if (reportError || !report) {
      return { error: "Could not load the report." };
    }

    // Map actions to corresponding status
    let newStatus = report.status;
    let actionNotes = "";

    switch (action) {
      case "dismiss":
        newStatus = "dismissed";
        actionNotes = "Content dismissed by moderator";
        break;
      case "warn_user":
        newStatus = "under_review";
        actionNotes = "User warned by moderator - awaiting compliance";
        break;
      case "escalate_to_legal":
        newStatus = "escalated";
        actionNotes = "Escalated to legal team for review";
        break;
    }

    const actionText = actionNotes + (reason ? " - " + reason : "");
    // A repeated decision must not append a second action or contact the
    // owner twice. Keep earlier moderation notes intact.
    const reviewed = Date.parse(report.reviewed_at ?? "");
    if (
      report.status === newStatus &&
      Number.isFinite(reviewed) &&
      report.resolution_notes?.endsWith(
        `\n[Action taken] ${new Date(reviewed).toISOString()}: ${actionText}`,
      )
    )
      return {
        success: true,
        unchanged: true,
        message: "Action already recorded.",
      };
    const prior = normalizeReportStatus(report.status);
    if (prior === "resolved" || prior === "dismissed")
      return {
        error: "This case was already closed. Its decision was preserved.",
      };
    const now = new Date().toISOString();
    const resolutionNotes = `${report.resolution_notes || ""}\n[Action taken] ${now}: ${actionText}`;
    let write = supabase
      .from("content_reports")
      .update({
        status: newStatus,
        resolution_notes: resolutionNotes,
        reviewed_by: userId,
        reviewed_at: now,
        updated_at: now,
      })
      .eq("id", reportId);
    write =
      report.updated_at == null
        ? write.is("updated_at", null)
        : write.eq("updated_at", report.updated_at);
    write =
      report.status == null
        ? write.is("status", null)
        : write.eq("status", report.status);
    const { data, error } = await write
      .select("id,status,reviewed_by,updated_at")
      .maybeSingle();
    if (
      error ||
      !data ||
      data.id !== reportId ||
      data.status !== newStatus ||
      data.reviewed_by !== userId
    )
      return {
        error:
          "Could not confirm this action. Refresh the report before continuing.",
      };

    if (action === "warn_user") {
      await notifyContentOwnerOfModeration({
        supabase,
        contentType: report.content_type,
        contentId: report.content_id,
        action,
        reason: reason || actionNotes,
      });
    }

    return {
      success: true,
      data,
      message: `Action '${action}' taken on report ${reportId}`,
    };
  } catch {
    return {
      error:
        "Could not confirm this action. Refresh the report before continuing.",
    };
  }
}
