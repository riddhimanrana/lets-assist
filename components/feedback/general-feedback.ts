import { publicAnalyticsUrl } from "@/lib/analytics-privacy";
import { createClient } from "@/lib/supabase/client";

type Feedback = {
  userId: string;
  email: string;
  section: "issue" | "idea" | "other";
  title: string;
  message: string;
};

export function createFeedbackWriter() {
  let pending: Promise<void> | null = null;
  let lastAttempt: { key: string; id: string } | null = null;

  return (input: Feedback) => {
    const row = {
      user_id: input.userId,
      section: input.section,
      email: input.email.trim(),
      title: input.title.trim(),
      feedback: input.message.trim(),
      page_path: publicAnalyticsUrl(window.location.href)?.pathname ?? null,
    };
    const key = JSON.stringify(row);
    if (pending) {
      return lastAttempt?.key === key
        ? pending
        : Promise.reject(new Error("Another request is in progress."));
    }
    if (lastAttempt?.key !== key) {
      lastAttempt = { key, id: crypto.randomUUID() };
    }
    const { id } = lastAttempt;

    async function write() {
      const db = createClient();
      const { error } = await db.from("feedback").insert({ id, ...row });
      if (!error) return;
      if (error.code !== "23505") throw error;

      // A lost response can leave a saved request. Confirm the exact row on retry.
      const result = await db
        .from("feedback")
        .select("user_id, section, email, title, feedback, page_path")
        .eq("id", id)
        .eq("user_id", row.user_id)
        .eq("purpose", "general")
        .single();
      const saved: Record<string, unknown> | null = result.data;
      if (
        result.error ||
        !saved ||
        Object.entries(row).some(([field, value]) => saved[field] !== value)
      ) {
        throw error;
      }
    }

    pending = write().finally(() => {
      pending = null;
    });
    return pending;
  };
}
