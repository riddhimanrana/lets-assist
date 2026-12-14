import "server-only";

import { z } from "zod";
import { getAdminClient } from "@/lib/supabase/admin";
import { contentEffect } from "../content-effects";
import { checkSuperAdmin } from "../../actions";
import { notifyContentOwnerOfModeration } from "./notifications";

const receipt = z.strictObject({
  id: z.guid(),
  status: z.enum(["resolved", "confirmed", "blocked"]),
  content_type: z.enum(["project", "profile", "organization"]),
  content_id: z.guid(),
  changed: z.boolean(),
  contentChanged: z.boolean(),
  notificationCreated: z.boolean(),
});

export async function enforceContent(
  queue: "flags" | "reports",
  id: string,
  action: "remove_content" | "block_content",
  reason?: string,
) {
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId)
    return { error: "Unauthorized - Admin access required" };
  if (
    !z.guid().safeParse(id).success ||
    (reason !== undefined &&
      (typeof reason !== "string" || reason.length > 10000))
  )
    return { error: "Invalid moderation decision." };

  const supabase = getAdminClient();
  const failure = {
    error:
      "Could not confirm the decision. Refresh the item to check its status.",
  };
  const status =
    queue === "reports"
      ? "resolved"
      : action === "block_content"
        ? "blocked"
        : "confirmed";
  try {
    const result = await supabase.rpc("enforce_admin_content_action", {
      p_actor_id: userId,
      p_queue: queue,
      p_item_id: id,
      p_action: action,
      p_reason: reason ?? null,
    });
    if (result.error) {
      if (result.error.code === "P0001")
        return {
          error:
            "This item has already been reviewed. Refresh before continuing.",
        };
      if (result.error.code === "P0002" || result.error.code === "22023")
        return {
          error:
            "This item or its content is unavailable. No changes were made.",
        };
      return failure;
    }
    const { data } = receipt.safeParse(result.data);
    if (
      !data ||
      data.id !== id ||
      data.status !== status ||
      (!data.changed && data.contentChanged) ||
      (!data.contentChanged && data.notificationCreated)
    )
      return failure;

    // The transaction owns both records. A retry or another case about an
    // already restricted target cannot contact its owner a second time.
    let notificationWarning: string | undefined;
    if (data.contentChanged) {
      try {
        const delivered = await notifyContentOwnerOfModeration({
          supabase,
          contentType: data.content_type,
          contentId: data.content_id,
          action,
          reason: contentEffect(data.content_type)?.reason,
          decisionEmailKey: `moderation/${queue}/${id}`,
        });
        if (!delivered && !data.notificationCreated)
          notificationWarning =
            "The decision was saved. The owner notification is unconfirmed.";
      } catch {
        if (!data.notificationCreated)
          notificationWarning =
            "The decision was saved. The owner notification is unconfirmed.";
      }
    }
    return {
      success: true,
      data,
      unchanged: !data.changed,
      notificationWarning,
    };
  } catch {
    return failure;
  }
}
