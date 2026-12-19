"use server";

import "server-only";

import { redirect } from "next/navigation";
import { getAdminClient } from "@/lib/supabase/admin";
import { checkSuperAdmin } from "./auth";
import { initialQuery } from "../components/FeedbackTabModel";
import {
  decision,
  filters,
  readFeedbackPage,
  target,
  type FeedbackPage,
  type FeedbackQuery,
  type FeedbackDecision,
} from "../feedback/contract";

const unavailable = { error: "We couldn’t load feedback. Please try again." };
const uncertain = {
  error:
    "We couldn’t confirm that change. Refresh the queue to check the current status.",
};

type PageResult = FeedbackPage | { error: string };
type WriteResult = { success: true } | { error: string };

export async function getAllFeedback(
  input: FeedbackQuery = initialQuery,
): Promise<PageResult> {
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId) redirect("/not-found");
  const parsed = filters.safeParse(input);
  if (!parsed.success)
    return { error: "Choose valid filters and a shorter search." };
  const query = parsed.data;
  try {
    const result = await getAdminClient().rpc("admin_feedback_page", {
      p_actor: userId,
      p_search: query.search,
      p_type: query.type,
      p_status: query.status,
      p_order: query.order,
      p_page: query.page,
    });
    if (result.error) return unavailable;
    const page = readFeedbackPage(result.data, query);
    return page ?? unavailable;
  } catch {
    return unavailable;
  }
}

async function review(input: {
  feedbackId: string;
  version: string;
  status: FeedbackDecision["status"] | "delete";
  notes?: string;
}): Promise<WriteResult> {
  try {
    const { isAdmin, userId } = await checkSuperAdmin();
    if (!isAdmin || !userId)
      return { error: "Administrator access is required." };
    const { data, error } = await getAdminClient().rpc(
      "review_platform_feedback",
      {
        p_actor: userId,
        p_feedback_id: input.feedbackId,
        p_version: input.version,
        p_action: input.status,
        p_notes: input.notes ?? null,
      },
    );
    if (error) return uncertain;
    if (data === "changed")
      return {
        error:
          "This feedback changed. Review the current submission before trying again.",
      };
    if (data === "absent")
      return { error: "This feedback has already been removed." };
    if (data === "truncated")
      return {
        error: "Only part of this submission is visible. It can’t be approved.",
      };
    return data === (input.status === "delete" ? "deleted" : "saved")
      ? { success: true }
      : uncertain;
  } catch {
    return uncertain;
  }
}

export async function deleteFeedback(
  feedbackId: string,
  version?: string,
): Promise<WriteResult> {
  const parsed = target.safeParse({ feedbackId, version });
  if (!parsed.success)
    return { error: "Refresh the queue before removing feedback." };
  return review({ ...parsed.data, status: "delete" });
}

export async function updateFeedbackModerationStatus(
  input: Omit<FeedbackDecision, "version"> & { version?: string },
): Promise<WriteResult> {
  const parsed = decision.safeParse(input);
  if (!parsed.success)
    return { error: "Review a current submission and choose a valid status." };
  return review(parsed.data);
}
