import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type TrustedAccessState =
  "new" | "pending" | "approved" | "declined" | "unavailable";
export type TrustedAccess = { state: TrustedAccessState; submittedAt?: string };

/** An absent row and an application awaiting a decision have different meanings. */
export async function readTrustedAccess(
  supabase: SupabaseClient,
  userId: string,
): Promise<TrustedAccess> {
  try {
    const [trust, application] = await Promise.all([
      supabase.rpc("is_trusted_member", { p_user: userId }),
      supabase
        .from("trusted_member")
        .select("status,created_at")
        .eq("user_id", userId)
        .maybeSingle(),
    ]);
    if (!trust.error && trust.data === true) return { state: "approved" };
    if (application.error) return { state: "unavailable" };
    if (application.data?.status === true) return { state: "approved" };
    if (trust.error || trust.data !== false) return { state: "unavailable" };
    if (!application.data) return { state: "new" };
    const { status, created_at } = application.data;
    if (status !== null && status !== false) return { state: "unavailable" };
    return {
      state: status === false ? "declined" : "pending",
      submittedAt: created_at,
    };
  } catch {
    return { state: "unavailable" };
  }
}
