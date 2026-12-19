import "server-only";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  readNotificationPreferences,
  type NotificationPreferences,
} from "./preferences";

const current = z.strictObject({
  email_notifications: z.boolean(),
  project_updates: z.boolean(),
  feedback_requests: z.boolean(),
  organization_updates: z.boolean(),
  general: z.boolean(),
});
const stored = z.strictObject({
  email_notifications: current.shape.email_notifications.nullable(),
  project_updates: current.shape.project_updates.nullable(),
  feedback_requests: current.shape.feedback_requests.nullable(),
  organization_updates: current.shape.organization_updates,
  general: current.shape.general.nullable(),
});
const keys = current.keyof().options;
const fields = keys.join(",");
type Key = keyof NotificationPreferences;
export type StoredPreferences = z.infer<typeof stored> | null;
export const editSchema = z.strictObject({
  accountId: z.string().uuid(),
  original: stored.nullable(),
  desired: current,
});
export type PreferenceEdit = z.infer<typeof editSchema>;
export type SaveResult =
  | { ok: true; row: StoredPreferences }
  | { ok: false; reason: "conflict" | "account" | "unavailable" | "invalid" };

export async function loadPreferences(
  client: SupabaseClient,
  userId: string,
): Promise<StoredPreferences> {
  const { data, error } = await client
    .from("notification_settings")
    .select(fields)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("Could not read notification preferences.");
  return stored.nullable().parse(data);
}

export async function savePreferences(
  client: SupabaseClient,
  userId: string,
  { original, desired }: PreferenceEdit,
): Promise<SaveResult> {
  const initial = readNotificationPreferences(original ?? {});
  const changes: Partial<NotificationPreferences> = {};
  const check = new Set<Key>();
  for (const key of keys) {
    if (desired[key] === initial[key]) continue;
    changes[key] = desired[key];
    check.add(key);
  }
  if (!check.size) return { ok: false, reason: "invalid" };
  // Old accounts inherit the feedback preference until the first explicit
  // choice. Preserve that choice if project updates change independently.
  if (
    original &&
    original.feedback_requests === null &&
    check.has("project_updates")
  ) {
    changes.feedback_requests = desired.feedback_requests;
    check.add("feedback_requests");
  }
  const table = client.from("notification_settings");
  const write = original
    ? table.update(changes).eq("user_id", userId)
    : table.upsert(
        { user_id: userId, ...changes },
        { onConflict: "user_id", ignoreDuplicates: true },
      );
  if (original) {
    for (const key of check) {
      const value = original[key];
      if (value === null) write.is(key, null);
      else write.eq(key, value);
    }
  }
  const { data, error } = await write.select(fields).maybeSingle();
  if (error) return { ok: false, reason: "unavailable" };
  // A lost response or a concurrent tab can leave no matching row. A retry
  // succeeds only if every field the user touched is already as requested.
  const row = data ? stored.parse(data) : await loadPreferences(client, userId);
  const actual = readNotificationPreferences(row ?? {});
  if (!row || [...check].some((key) => actual[key] !== desired[key]))
    return { ok: false, reason: "conflict" };
  return { ok: true, row };
}
