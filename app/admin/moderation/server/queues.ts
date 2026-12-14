"use server";
import { saveFlagDecision } from "./flag-decision";

import "server-only";

import { notifyAdminsBatched } from "@/services/admin-notifications";
import { checkSuperAdmin } from "../../actions";
import { enforceContent } from "./content-decision";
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
  if (status === "blocked")
    return enforceContent("flags", id, "block_content", reviewNotes);
  const result = await saveFlagDecision(id, status, reviewNotes);
  if (!result.data || !result.supabase || !result.userId)
    return { error: result.error ?? "Could not save the flag decision." };
  const { data: updatedFlag } = result;
  if (!result.changed) return { data: updatedFlag, unchanged: true };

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
