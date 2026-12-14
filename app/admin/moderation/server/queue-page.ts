import "server-only";

import { z } from "zod";
import { getAdminClient } from "@/lib/supabase/admin";
import { formatContentReportReporterLabel } from "@/lib/moderation/content-report-retention";
import { statisticsReadFailure } from "./statistics-read-result";
import { deriveSeverity } from "../../components/admin-status";
import type { ContentReport, FlaggedContent } from "../dashboard-types";

const profile = z.object({
  id: z.guid(),
  username: z.string().nullable(),
  full_name: z.string().nullable(),
  avatar_url: z.string().nullable(),
});
const common = {
  id: z.guid(),
  content_id: z.guid(),
  content_type: z.string(),
  created_at: z.iso.datetime({ offset: true }).nullable(),
  creator_details: profile.nullable(),
  content_details: profile
    .partial()
    .extend({
      title: z.string().nullish(),
      name: z.string().nullish(),
      creator_id: z.guid().nullish(),
    })
    .nullable(),
};
const details = z.object({
  shortSummary: z.string().optional(),
  verdict: z.string().optional(),
  reasoning: z.string().optional(),
  reasoningSteps: z
    .array(
      z.object({
        step: z.number(),
        title: z.string(),
        analysis: z.string(),
        conclusion: z.string(),
      }),
    )
    .optional(),
  toolsUsed: z.array(z.string()).optional(),
});
const report = z
  .object({
    ...common,
    status: z.enum([
      "pending",
      "under_review",
      "escalated",
      "dismissed",
      "resolved",
    ]),
    reason: z.string(),
    priority: z.string().nullable(),
    description: z.string(),
    reporter_reference: z.guid().nullable(),
    reporter: profile.nullable(),
    resolution_notes: z.string().nullable(),
    ai_metadata: details
      .extend({
        triagedAt: z.string().nullish(),
        priority: z.string().nullish(),
        recommendedAction: z.string().nullish(),
        suggestedStatus: z.string().nullish(),
        actionJustification: z.string().optional(),
        confidence: z.number().optional(),
        tags: z.array(z.string()).optional(),
        confidenceBreakdown: z
          .object({
            evidenceStrength: z.number(),
            severityAssessment: z.number(),
            contextClarity: z.number(),
          })
          .optional(),
      })
      .nullable()
      .catch(null),
  })
  .transform(({ reporter_reference, ...row }): ContentReport => ({
    ...row,
    reporter_label: formatContentReportReporterLabel(reporter_reference),
  }));
const flag = z
  .object({
    ...common,
    status: z.string(),
    flag_type: z.string(),
    confidence_score: z.number().nullable(),
    flag_details: details.nullable().catch(null),
    categories: z.record(z.string(), z.boolean()).nullable().catch(null),
  })
  .transform((row): FlaggedContent => ({
    ...row,
    severity: deriveSeverity(row.confidence_score),
    reason:
      row.flag_details?.shortSummary ||
      row.flag_details?.verdict ||
      row.flag_details?.reasoning ||
      row.flag_type,
  }));

export type QueuePage<T> =
  | { data: T[]; hasMore: boolean; error?: never }
  | { error: string; data?: never; hasMore?: never };

export function readModerationPage(
  actorId: string,
  queue: "reports",
  status: string | undefined,
  page: number,
): Promise<QueuePage<ContentReport>>;
export function readModerationPage(
  actorId: string,
  queue: "flags",
  status: string | undefined,
  page: number,
): Promise<QueuePage<FlaggedContent>>;
export async function readModerationPage(
  actorId: string,
  queue: "reports" | "flags",
  status: string | undefined,
  page: number,
): Promise<QueuePage<ContentReport | FlaggedContent>> {
  if (
    !Number.isSafeInteger(page) ||
    page < 0 ||
    page > 2147483647 ||
    (status !== undefined && typeof status !== "string")
  )
    return { error: "Invalid moderation page." };
  try {
    const { data, error } = await getAdminClient().rpc(
      "get_admin_moderation_page",
      {
        p_actor_id: actorId,
        p_queue: queue,
        p_status: status ?? null,
        p_page: page,
      },
    );
    if (error) throw error;
    const { items, hasMore } = z
      .strictObject({
        hasMore: z.boolean(),
        items: z.array(queue === "reports" ? report : flag).max(50),
      })
      .parse(data);
    if (
      (hasMore && items.length !== 50) ||
      items.some((row) => status !== undefined && row.status !== status) ||
      new Set(items.map((row) => row.id)).size !== items.length
    )
      throw new Error("Unexpected queue page");
    return { data: items, hasMore };
  } catch (error) {
    statisticsReadFailure(
      queue === "reports" ? "reports" : "moderation",
      error,
    );
    return { error: "Unable to load this queue. Please try again." };
  }
}
