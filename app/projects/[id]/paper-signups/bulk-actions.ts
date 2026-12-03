"use server";

import { z } from "zod";
import { requirePaperScanAccess } from "./access";

const BULK_CHUNK = 60;

const bulkSchema = z
  .object({
    projectId: z.string().uuid(),
    batchId: z.string().uuid(),
    updates: z
      .array(
        z
          .object({
            rowId: z.string().uuid(),
            expectedRevision: z.number().int().nonnegative(),
            confirm: z.boolean().optional(),
            decision: z.enum(["include", "exclude"]).optional(),
            timeExceptionReason: z.string().trim().min(1).max(1000).optional(),
            attendanceIntervals: z
              .array(
                z
                  .object({
                    checkIn: z.string().datetime({ offset: true }).nullable(),
                    checkOut: z.string().datetime({ offset: true }).nullable(),
                  })
                  .strict(),
              )
              .min(1)
              .max(20)
              .optional(),
          })
          .strict(),
      )
      .min(1)
      .max(BULK_CHUNK),
  })
  .strict();

export type BulkRowUpdate = z.infer<typeof bulkSchema>["updates"][number];

/**
 * Apply the same reviewed change to several rows. Each row still goes through
 * the single-row RPC with its expected revision, so a row someone else edited
 * is reported back instead of being overwritten, and one failure never hides
 * the rows that were saved.
 */
export async function bulkUpdatePaperScanRows(input: {
  projectId: string;
  batchId: string;
  updates: BulkRowUpdate[];
}): Promise<
  | { updated: string[]; conflicts: string[]; failed: string[]; error?: string }
  | { error: string }
> {
  const parsed = bulkSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid bulk review request." };
  const { projectId, batchId, updates } = parsed.data;
  const access = await requirePaperScanAccess(projectId);
  if (!access.ok) return { error: access.error };

  const updated: string[] = [];
  const conflicts: string[] = [];
  const failed: string[] = [];
  for (const update of updates) {
    const patch: Record<string, unknown> = {
      expectedRevision: update.expectedRevision,
    };
    if (update.attendanceIntervals) {
      patch.attendanceIntervals = update.attendanceIntervals;
      patch.checkInTime = update.attendanceIntervals[0]?.checkIn ?? null;
      patch.checkOutTime = update.attendanceIntervals.at(-1)?.checkOut ?? null;
    }
    if (update.timeExceptionReason)
      patch.timeExceptionReason = update.timeExceptionReason;
    if (update.decision) patch.decision = update.decision;
    if (update.confirm !== undefined) {
      patch.reviewAcknowledged = update.confirm;
      patch.identityConfirmed = update.confirm;
      if (update.confirm) patch.decision = "include";
    }
    let response;
    try {
      response = await access.admin.rpc("update_paper_scan_review_row", {
        p_batch_id: batchId,
        p_project_id: projectId,
        p_row_id: update.rowId,
        p_actor_id: access.userId,
        p_patch: patch,
      });
    } catch {
      return {
        updated,
        conflicts,
        failed,
        error:
          "The last change could not be confirmed. Refresh before trying again.",
      };
    }
    const { data: outcome, error } = response;
    if (error?.code === "PT409") conflicts.push(update.rowId);
    else if (error || outcome !== "updated") {
      if (outcome === "not_review")
        return {
          updated,
          conflicts,
          failed,
          error: "This batch is no longer in review.",
        };
      failed.push(update.rowId);
    } else updated.push(update.rowId);
  }
  return { updated, conflicts, failed };
}
