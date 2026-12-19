import type { FeedbackPage, FeedbackQuery } from "../feedback/contract";

export type { FeedbackPage, FeedbackQuery };
export type FeedbackItem = FeedbackPage["data"][number];
export type ModerationStatus = FeedbackItem["moderation_status"];
export type FeedbackCounts = FeedbackPage["counts"];

export const initialQuery: FeedbackQuery = {
  search: "",
  type: "all",
  status: "all",
  order: "pending_first",
  page: 1,
};

export const statusLabel: Record<ModerationStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  flagged: "Flagged",
  archived: "Archived",
};

export function getValidDate(input: string | null | undefined) {
  if (!input) return null;
  const value = new Date(input);
  return Number.isNaN(value.getTime()) ? null : value;
}
