import "server-only";

import { z } from "zod";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  statisticsReadFailure,
  type StatisticsReadResult,
} from "../moderation/server/statistics-read-result";

const count = z.number().int().nonnegative();
const timestamp = z.iso.datetime({ offset: true }).nullable();
const base = { id: z.guid(), created_at: timestamp };
const snapshot = z
  .strictObject({
    feedbackCount: count,
    trustedPendingCount: count,
    reports: z.strictObject({
      total: count,
      pending: count,
      underReview: count,
      escalated: count,
      resolved: count,
      highPriority: count,
      openHighPriority: count,
      recentWeek: count,
    }),
    moderation: z.strictObject({
      total: count,
      pending: count,
      pendingReports: count,
      pendingFlags: count,
      resolved: count,
      blocked: count,
      critical: count,
      recentWeek: count,
      aiApproved: count,
      automationTotal: count,
      automationLast24h: count,
      lastAutomationAt: timestamp,
    }),
    reportPreview: z
      .array(
        z.strictObject({
          ...base,
          reason: z.string().max(200),
          priority: z.string().nullable(),
          status: z.enum(["pending", "under_review", "escalated"]),
        }),
      )
      .max(4),
    flaggedContent: z
      .array(
        z.strictObject({
          ...base,
          flag_type: z.string().max(200),
          confidence_score: z.number().nullable(),
        }),
      )
      .max(3),
  })
  .refine(({ reports: r, moderation: m, reportPreview, flaggedContent }) => {
    const open = r.pending + r.underReview + r.escalated;
    return (
      r.pending === m.pendingReports &&
      m.pending === r.pending + m.pendingFlags &&
      r.total >= open + r.resolved &&
      m.total >= r.total + m.pendingFlags &&
      r.openHighPriority <= Math.min(open, r.highPriority) &&
      r.highPriority <= r.total &&
      r.recentWeek <= r.total &&
      m.recentWeek <= m.total &&
      m.automationLast24h <= m.automationTotal &&
      m.automationTotal <= m.total &&
      m.pending + m.resolved <= m.total &&
      m.critical <= m.total &&
      reportPreview.length === Math.min(4, open) &&
      flaggedContent.length === Math.min(3, m.pendingFlags) &&
      new Set(reportPreview.map((row) => row.id)).size ===
        reportPreview.length &&
      new Set(flaggedContent.map((row) => row.id)).size ===
        flaggedContent.length
    );
  });

export type AdminQueueSnapshot = z.infer<typeof snapshot>;

// Server-only, never an action. Callers supply the freshly authenticated actor,
// never a request parameter. The RPC checks the current database role again.
export async function readAdminQueueSnapshot(
  actorId: string,
  scope: "reports" | "moderation" = "moderation",
): Promise<StatisticsReadResult<AdminQueueSnapshot>> {
  try {
    const { data, error } = await getAdminClient().rpc(
      "get_admin_queue_snapshot",
      {
        p_actor_id: actorId,
      },
    );
    if (error) return statisticsReadFailure(scope, error);
    const parsed = snapshot.safeParse(data);
    if (!parsed.success) return statisticsReadFailure(scope, parsed.error);
    return { data: parsed.data };
  } catch (error) {
    return statisticsReadFailure(scope, error);
  }
}
