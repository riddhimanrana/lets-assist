"use server";

import "server-only";
import { z } from "zod";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { createClient } from "@/lib/supabase/server";
import {
  feedbackLimits,
  feedbackTypes,
  uncertainFeedback,
  type FeedbackResult,
} from "@/lib/feedback/general";
import { withinFeedbackQuota } from "./quota";

const submission = z
  .object({
    id: z.string().uuid(),
    actor: z.string().uuid(),
    section: z.enum(feedbackTypes),
    title: z.string().trim().min(1).max(feedbackLimits.title),
    feedback: z.string().trim().min(1).max(feedbackLimits.feedback),
  })
  .strict();

const unconfirmed: FeedbackResult = {
  status: "uncertain",
  error: uncertainFeedback,
};
const blocked = (error: string): FeedbackResult => ({
  status: "blocked",
  error,
});

// The primary key doubles as a receipt. Resolve only an exact match in the
// caller's general feedback, even when the caller also moderates other users.
async function receipt(
  db: Awaited<ReturnType<typeof createClient>>,
  request: z.infer<typeof submission>,
): Promise<FeedbackResult | null> {
  const { data, error } = await db
    .from("feedback")
    .select("id,section,title,feedback")
    .eq("user_id", request.actor)
    .eq("purpose", "general")
    .eq("id", request.id)
    .maybeSingle();
  if (error) return unconfirmed;
  if (!data) return null;
  return data.id === request.id &&
    data.section === request.section &&
    data.title === request.title &&
    data.feedback === request.feedback
    ? { status: "saved" }
    : blocked(
        "This draft was already submitted with different details. Reopen feedback to start another message.",
      );
}

export async function saveGeneralFeedback(
  input: unknown,
): Promise<FeedbackResult> {
  const parsed = submission.safeParse(input);
  if (!parsed.success)
    return blocked("Check the subject and description, then try again.");
  const request = parsed.data;
  try {
    const { user, error, requiresMfa } = await getAuthUser({
      sensitive: true,
      checkMfa: true,
    });
    if (requiresMfa || error || !user?.email || user.id !== request.actor) {
      return blocked(
        "Sign in again with the same account to send this feedback.",
      );
    }
    const db = await createClient();
    const existing = await receipt(db, request);
    if (existing) return existing;
    if (!(await withinFeedbackQuota(user.id, "general-feedback"))) {
      return blocked(
        "Feedback is temporarily unavailable. Please try again later.",
      );
    }
    // No URL, query string, referrer, browser fingerprint or profile snapshot.
    // Keep the authenticated RLS boundary for the write and both reads.
    try {
      const result = await db
        .from("feedback")
        .insert({
          id: request.id,
          purpose: "general",
          user_id: user.id,
          email: user.email,
          section: request.section,
          title: request.title,
          feedback: request.feedback,
        })
        .select("id")
        .single();
      if (!result.error && result.data?.id === request.id)
        return { status: "saved" };
    } catch {
      // A committed insert can lose its response. Re-read before reporting it.
    }
    return (await receipt(db, request)) ?? unconfirmed;
  } catch {
    return unconfirmed;
  }
}
