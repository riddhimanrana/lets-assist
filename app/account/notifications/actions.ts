"use server";

import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { createClient } from "@/lib/supabase/server";
import {
  editSchema,
  savePreferences,
  type PreferenceEdit,
  type SaveResult,
} from "./preference-store";

export async function saveNotificationPreferences(
  input: PreferenceEdit,
): Promise<SaveResult> {
  const parsed = editSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  try {
    const { user, error } = await getAuthUser({ sensitive: true });
    if (error || !user || user.id !== parsed.data.accountId)
      return { ok: false, reason: "account" };
    return await savePreferences(await createClient(), user.id, parsed.data);
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
