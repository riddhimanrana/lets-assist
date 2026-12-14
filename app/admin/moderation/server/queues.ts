"use server";
import { safeConsole } from "@/lib/safe-console";

import "server-only";

import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { notifyAdminsBatched } from "@/services/admin-notifications";
import { checkSuperAdmin } from "../../actions";
import { softRemoveContent } from "./enforcement";
import { notifyContentOwnerOfModeration } from "./notifications";
import type { ModerationStats } from "../dashboard-types";
import { readAdminQueueSnapshot } from "../../server/queue-snapshot";
import { readModerationPage, type QueuePage } from "./queue-page";
import type { StatisticsReadResult } from "./statistics-read-result";
import type { FlaggedFilter, FlaggedContent } from "../dashboard-types";

export async function getFlaggedContent(
  status?: FlaggedFilter,
  page = 0,
): Promise<QueuePage<FlaggedContent>> {
  "use server";
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId)
    return { error: "Unauthorized - Admin access required" };
  return readModerationPage(userId, "flags", status, page);
}

/**
 * Get moderation logs for a specific user
 */
export async function getUserModerationLogs(_userId: string) {
  "use server";
  // moderation_logs table doesn't exist yet, return empty array
  return { data: [] };
}

/**
 * Update flagged content status
 */
export async function updateFlaggedContentStatus(
  id: string,
  status: "pending" | "blocked" | "confirmed" | "dismissed",
  reviewNotes?: string,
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

  const { data: existingFlags, error: checkError } = await supabase
    .from("content_flags")
    .select("id")
    .eq("id", id);

  if (checkError) {
    safeConsole.error("Error checking flagged content:", id, checkError);
    return { error: `Failed to check flagged content: ${checkError.message}` };
  }

  if (!existingFlags || existingFlags.length === 0) {
    safeConsole.error("Flagged content not found:", id);
    return { error: "Flagged content not found" };
  }

  const { data, error } = await supabase
    .from("content_flags")
    .update({
      status,
      reviewed_by: user?.id,
      reviewed_at: new Date().toISOString(),
      review_notes: reviewNotes,
    })
    .eq("id", id)
    .select();

  if (error) {
    safeConsole.error("Error updating flagged content:", error);
    return { error: error.message };
  }

  if (!data || data.length === 0) {
    safeConsole.error("No data returned after update for flagged content:", id);
    return { error: "Failed to update flagged content" };
  }

  const updatedFlag = data[0];

  if (
    status === "blocked" &&
    updatedFlag?.content_id &&
    updatedFlag?.content_type
  ) {
    await softRemoveContent(
      supabase,
      updatedFlag.content_type,
      updatedFlag.content_id,
      "block_content",
      user?.id || "system",
      reviewNotes ||
        `Flagged for ${updatedFlag.flag_type || "policy violation"}`,
    );

    await notifyContentOwnerOfModeration({
      supabase,
      contentType: updatedFlag.content_type,
      contentId: updatedFlag.content_id,
      action: "block_content",
      reason: reviewNotes || updatedFlag.flag_type || "Policy violation",
    });
  }

  if (
    updatedFlag?.content_id &&
    updatedFlag?.content_type &&
    updatedFlag?.flag_type
  ) {
    await notifyAdminsBatched({
      type: "flagged_content",
      contentId: updatedFlag.content_id,
      contentType: updatedFlag.content_type,
      flagType: updatedFlag.flag_type,
      confidenceScore: updatedFlag.confidence_score,
    });
  }

  return { data: updatedFlag };
}

/**
 * Get moderation statistics
 */
export async function getModerationStats(): Promise<
  StatisticsReadResult<ModerationStats>
> {
  "use server";
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId)
    return { error: "Unauthorized - Admin access required" };
  const result = await readAdminQueueSnapshot(userId);
  if (!result.data) return result;
  return { data: { ...result.data.moderation, monthlyActivity: 0 } };
}

/**
 * Get repeat offenders (users with multiple violations)
 */
export async function getRepeatOffenders() {
  "use server";
  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) {
    return { error: "Unauthorized - Admin access required" };
  }

  // content_flags doesn't have user_id, so this function is not applicable yet
  return { data: [] };
}
