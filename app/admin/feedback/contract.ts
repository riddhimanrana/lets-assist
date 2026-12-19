import "server-only";

import { z } from "zod";

const count = z.number().int().nonnegative();
const status = z.enum(["pending", "approved", "flagged", "archived"]);
const section = z.enum(["experience", "idea", "issue", "other"]);
const version = z.string().min(1).max(180);

export const filters = z.strictObject({
  search: z.string().trim().max(120),
  type: z.union([z.literal("all"), section]),
  status: z.union([z.literal("all"), status]),
  order: z.enum(["pending_first", "newest", "oldest"]),
  page: z.number().int().min(1).max(2147483647),
});

export const target = z.strictObject({ feedbackId: z.guid(), version });
export const decision = target.extend({
  status,
  notes: z.string().trim().max(2000).optional(),
});

const item = z.strictObject({
  id: z.guid(),
  version,
  title: z.string(),
  feedback: z.string(),
  truncated: z.boolean(),
  section,
  email: z.string(),
  rating: z.number().int().min(1).max(5).nullable(),
  created_at: z.string().nullable(),
  moderation_status: status,
  moderation_reviewed_at: z.string().nullable(),
  profiles: z
    .strictObject({
      full_name: z.string().nullable(),
      username: z.string().nullable(),
    })
    .nullable(),
});
const snapshot = z.strictObject({
  items: z.array(item),
  page: z.number().int().positive(),
  pageSize: z.number().int().min(1).max(100),
  matched: count,
  counts: z.strictObject({
    total: count,
    pending: count,
    flagged: count,
    approved: count,
    archived: count,
  }),
});

export type FeedbackQuery = z.infer<typeof filters>;
type Snapshot = z.infer<typeof snapshot>;
export type FeedbackPage = Omit<Snapshot, "items"> & {
  data: Snapshot["items"];
};
export type FeedbackDecision = z.infer<typeof decision>;

// A partial response must never look like an empty inbox or a successful review.
export function readFeedbackPage(
  value: unknown,
  query: FeedbackQuery,
): FeedbackPage | null {
  const parsed = snapshot.safeParse(value);
  if (!parsed.success) return null;
  const { counts, items, matched, page, pageSize } = parsed.data;
  if (
    counts.pending + counts.flagged + counts.approved + counts.archived !==
    counts.total
  )
    return null;
  if (
    matched !== (query.status === "all" ? counts.total : counts[query.status])
  )
    return null;
  const expectedPage = Math.min(
    query.page,
    Math.max(1, Math.ceil(matched / pageSize)),
  );
  if (
    page !== expectedPage ||
    items.length !== Math.min(pageSize, matched - (page - 1) * pageSize)
  )
    return null;
  if (
    new Set(items.map((row) => row.id)).size !== items.length ||
    items.some(
      (row) =>
        (query.status !== "all" && row.moderation_status !== query.status) ||
        (query.type !== "all" && row.section !== query.type),
    )
  )
    return null;
  const { items: data, ...meta } = parsed.data;
  return { data, ...meta };
}
