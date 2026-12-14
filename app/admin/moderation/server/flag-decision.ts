import "server-only";

import { z } from "zod";
import { getAdminClient } from "@/lib/supabase/admin";
import { checkSuperAdmin } from "../../actions";

const fields =
  "id,content_type,content_id,flag_type,confidence_score,status,reviewed_by,reviewed_at,review_notes";
const decision = z.object({
  id: z.guid(),
  status: z.enum(["pending", "confirmed", "dismissed"]),
  notes: z.string().max(10000).optional(),
});

export async function saveFlagDecision(
  id: string,
  status: string,
  notes?: string,
) {
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId)
    return { error: "Unauthorized - Admin access required" };
  if (!decision.safeParse({ id, status, notes }).success)
    return { error: "Invalid flag decision." };
  const supabase = getAdminClient();
  const { data: flag, error: readError } = await supabase
    .from("content_flags")
    .select(fields)
    .eq("id", id)
    .maybeSingle();
  if (readError) return { error: "Could not load the flagged content." };
  if (!flag) return { error: "Flagged content not found." };
  if (
    flag.status === status &&
    (notes === undefined || flag.review_notes === notes)
  )
    return { data: flag, changed: false, supabase, userId };

  if (flag.status && flag.status !== "pending")
    return {
      error:
        "This flag has already been reviewed. Its previous decision was preserved.",
    };

  // Concurrent submissions may see the same row. Only one review owns the
  // subsequent content change and its notifications.
  let write = supabase
    .from("content_flags")
    .update({
      status,
      reviewed_by: userId,
      reviewed_at: new Date().toISOString(),
      review_notes: notes,
    })
    .eq("id", id);
  write =
    flag.reviewed_at == null
      ? write.is("reviewed_at", null)
      : write.eq("reviewed_at", flag.reviewed_at);
  write =
    flag.status == null
      ? write.is("status", null)
      : write.eq("status", flag.status);
  const { data, error } = await write.select(fields).maybeSingle();
  if (error) return { error: "Could not save the flag decision." };
  if (
    !data ||
    data.id !== id ||
    data.status !== status ||
    data.reviewed_by !== userId
  )
    return { error: "The flag changed. Refresh before making a new decision." };
  return { data, changed: true, supabase, userId };
}
