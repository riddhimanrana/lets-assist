export const feedbackTypes = ["issue", "idea", "other"] as const;
export type FeedbackType = (typeof feedbackTypes)[number];
export const feedbackLimits = { title: 100, feedback: 2000 };

export const uncertainFeedback =
  "We couldn’t confirm your feedback. Retry the same message to check it and avoid a duplicate.";
export type FeedbackResult =
  { status: "saved" } | { status: "blocked" | "uncertain"; error: string };
