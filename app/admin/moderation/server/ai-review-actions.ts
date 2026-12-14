"use server";
import { safeConsole } from "@/lib/safe-console";

import "server-only";

import { saveReportTriage } from "./report-triage";
import { normalizeReportStatus } from "../report-status";
import { getAdminClient } from "@/lib/supabase/admin";
import { notifyAdminsBatched } from "@/services/admin-notifications";
import { checkSuperAdmin } from "../../actions";
import {
  analyzeProjectWithAi,
  analyzeReportWithAi,
  buildProjectFlagDetails,
} from "../ai-review";
import { takeModeratorAction } from "./enforcement";

export async function runAiReviewForReport(reportId: string) {
  "use server";
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId)
    return { error: "Unauthorized - Admin access required" };
  const supabase = getAdminClient();
  const { data: report, error: reportError } = await supabase
    .from("content_reports")
    .select(
      "id,reason,description,content_type,content_id,status,reviewed_by,updated_at",
    )
    .eq("id", reportId)
    .maybeSingle();

  if (reportError) {
    safeConsole.error("Error fetching report for AI review:", reportError);
    return {
      error:
        "Could not confirm the moderation request. Refresh before trying again.",
    };
  }

  if (!report) {
    return { error: "Report not found" };
  }

  if (
    report.reviewed_by ||
    !["pending", "under_review"].includes(normalizeReportStatus(report.status))
  )
    return { error: "This report already has a human decision." };
  let contentDetails = "";
  if (report.content_type === "project") {
    const { data: project } = await supabase
      .from("projects")
      .select("title, description")
      .eq("id", report.content_id)
      .maybeSingle();
    if (project) {
      contentDetails = `Project Title: ${project.title}\nProject Description: ${project.description || "N/A"}`;
    }
  } else if (report.content_type === "organization") {
    const { data: org } = await supabase
      .from("organizations")
      .select("name, description")
      .eq("id", report.content_id)
      .maybeSingle();
    if (org) {
      contentDetails = `Organization Name: ${org.name}\nOrganization Description: ${org.description || "N/A"}`;
    }
  } else if (report.content_type === "profile") {
    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name, username")
      .eq("id", report.content_id)
      .maybeSingle();
    if (profile) {
      contentDetails = `Profile: ${profile.full_name || profile.username || "Unknown user"}`;
    }
  }

  const { metadata, clampedStatus, triagedAt } = await analyzeReportWithAi(
    {
      id: report.id,
      reason: report.reason,
      description: report.description,
      content_type: report.content_type,
      content_id: report.content_id,
    },
    contentDetails,
  );

  const outcome = await saveReportTriage(supabase, report, {
    priority: metadata.priority,
    status: clampedStatus,
    ai_metadata: metadata,
    updated_at: triagedAt,
  });
  if (outcome !== "saved")
    return {
      error:
        "Could not save the review. Refresh the report to check for changes.",
    };

  return { data: metadata };
}

/**
 * Run AI review for a single project
 */
export async function runAiReviewForProject(projectId: string) {
  "use server";
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId)
    return { error: "Unauthorized - Admin access required" };
  const supabase = getAdminClient();
  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select("id, title, description")
    .eq("id", projectId)
    .maybeSingle();

  if (projectError) {
    safeConsole.error("Error fetching project for AI review:", projectError);
    return {
      error:
        "Could not confirm the moderation request. Refresh before trying again.",
    };
  }

  if (!project) {
    return { error: "Project not found" };
  }

  const decision = await analyzeProjectWithAi({
    id: project.id,
    title: project.title,
    description: project.description,
  });

  if (!decision.isFlagged) {
    return { data: { flagged: false, decision } };
  }

  const { data: existingFlags, error: existingError } = await supabase
    .from("content_flags")
    .select("id, status, flag_source, reviewed_at")
    .eq("content_type", "project")
    .eq("content_id", project.id)
    .order("created_at", { ascending: false })
    .limit(1);

  if (existingError) {
    safeConsole.error("Error checking existing flags:", existingError);
    return {
      error:
        "Could not confirm the moderation request. Refresh before trying again.",
    };
  }

  const flagPayload = {
    flag_type: decision.flagType ?? "other",
    confidence_score: decision.confidenceScore,
    flag_details: buildProjectFlagDetails(decision),
  };

  if (existingFlags && existingFlags.length > 0) {
    const latest = existingFlags[0];
    if (
      latest.status !== "pending" ||
      latest.reviewed_at ||
      latest.flag_source !== "ai"
    )
      return {
        error:
          "The latest flag is not an open AI flag. Its review was preserved.",
      };
    const { data, error: updateError } = await supabase
      .from("content_flags")
      .update(flagPayload)
      .eq("id", latest.id)
      .eq("status", "pending")
      .eq("flag_source", "ai")
      .is("reviewed_at", null)
      .select("id")
      .maybeSingle();
    if (updateError || data?.id !== latest.id)
      return {
        error:
          "Could not confirm the update. Refresh the flag before continuing.",
      };

    return { data: { flagged: true, decision } };
  }

  const { error: insertError } = await supabase.from("content_flags").insert({
    content_type: "project",
    content_id: project.id,
    flag_source: "ai",
    status: "pending",
    ...flagPayload,
  });

  if (insertError) {
    safeConsole.error("Error inserting new flag after AI review:", insertError);
    return {
      error:
        "Could not confirm the moderation request. Refresh before trying again.",
    };
  }

  await notifyAdminsBatched({
    type: "flagged_content",
    contentId: project.id,
    contentType: "project",
    flagType: decision.flagType ?? "other",
    confidenceScore: decision.confidenceScore,
  });

  return { data: { flagged: true, decision } };
}

/**
 * Apply the AI recommendation for a report
 */
export async function applyAiRecommendationForReport(reportId: string) {
  "use server";
  const supabase = getAdminClient();
  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) {
    return { error: "Unauthorized - Admin access required" };
  }

  const { data: report, error } = await supabase
    .from("content_reports")
    .select("id, ai_metadata")
    .eq("id", reportId)
    .maybeSingle();

  if (error) {
    safeConsole.error("Error fetching report for AI action:", error);
    return {
      error:
        "Could not confirm the moderation request. Refresh before trying again.",
    };
  }

  if (!report) {
    return { error: "Report not found" };
  }

  const recommendedAction = report.ai_metadata?.recommendedAction as
    | "none"
    | "warn_user"
    | "remove_content"
    | "block_content"
    | "escalate_to_legal"
    | undefined;

  if (!recommendedAction || recommendedAction === "none") {
    return { error: "No actionable AI recommendation available" };
  }

  // Never send a model paraphrase or report text to the person under review.
  const reason =
    "A moderator reviewed this content against our community guidelines.";

  return takeModeratorAction(reportId, recommendedAction, reason);
}

export async function runAiScan() {
  "use server";
  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) {
    return { error: "Unauthorized - Admin access required" };
  }

  try {
    const { performAiModerationScan } = await import("../ai-scan-logic");
    const result = await performAiModerationScan();
    if (
      result?.applied?.projectFlags?.length ||
      result?.applied?.reportTriages?.length
    ) {
      await notifyAdminsBatched({
        type: "flagged_content",
        contentId: "batch",
        contentType: "ai_scan",
        flagType: "scan_results",
      });
    }
    return { success: true, data: result };
  } catch (e) {
    safeConsole.error("AI scan exception:", e);
    return {
      error: "The moderation scan could not be completed.",
    };
  }
}
