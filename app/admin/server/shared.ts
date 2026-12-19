import "server-only";
import { safeConsole } from "@/lib/safe-console";

import { getAdminClient } from "@/lib/supabase/admin";
import type { AccountAccessStatus } from "@/lib/auth/account-access";

export type NotificationSeverity = "info" | "warning" | "success";

export function isObjectRecord(
  value: unknown,
): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function readBannedUntil(user: unknown): string | null {
  if (!isObjectRecord(user)) return null;
  return typeof user.banned_until === "string" ? user.banned_until : null;
}

export type UserAccessControlResult = {
  id: string;
  email: string | null;
  fullName: string | null;
  username: string | null;
  bannedUntil: string | null;
  access: {
    status: AccountAccessStatus;
    reason: string | null;
    updatedAt: string | null;
    updatedBy: string | null;
  };
};

export async function createServerNotification(
  userId: string,
  title: string,
  body: string,
  severity: NotificationSeverity = "info",
  actionUrl?: string,
) {
  const supabase = getAdminClient();

  try {
    const { error } = await supabase.from("notifications").insert({
      user_id: userId,
      title,
      body,
      type: "general",
      severity,
      action_url: actionUrl,
      displayed: false,
      read: false,
    });

    if (error) {
      safeConsole.error("Error creating notification:", error);
    }
  } catch (error) {
    safeConsole.error("Exception creating notification:", error);
  }
}
