import "server-only";

import type { createClient } from "@/lib/supabase/server";
import { normalizeIdempotencyKey } from "./create-support";

type Client = Awaited<ReturnType<typeof createClient>>;
export const draftChanged = {
  conflict: true,
  error:
    "This draft changed or was removed. Refresh to review it, or save your edits as a new draft.",
} as const;

// Keep the exact database value, including sub-millisecond precision. Using
// Date.toISOString() here would lose part of a Postgres update timestamp.
export function validDraftVersion(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u.test(
      value,
    )
  );
}

export async function readDraftVersion(db: Client, userId: string, id: string) {
  const { data, error } = await db
    .from("project_drafts")
    .select("updated_at")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return undefined;
  return data ? (data.updated_at as string) : null;
}

export async function removeDraftVersion(
  db: Client,
  userId: string,
  id: string,
  version?: string,
) {
  if (!normalizeIdempotencyKey(id) || !validDraftVersion(version))
    return draftChanged;
  const { data, error } = await db
    .from("project_drafts")
    .delete()
    .eq("id", id)
    .eq("user_id", userId)
    .eq("updated_at", version)
    .select("id")
    .maybeSingle();
  if (error)
    return { error: "The draft could not be removed. Please try again." };
  if (data) return { success: true };
  const current = await readDraftVersion(db, userId, id);
  if (current === null) return { success: true }; // Lost response or concurrent removal.
  if (current === undefined || current === version)
    return {
      error: "We couldn't confirm removal. Refresh to check this draft.",
    };
  return draftChanged;
}

export async function checkEditorDraft(
  db: Client,
  userId: string,
  form: FormData,
) {
  if (!form.has("sourceDraftId")) return null;
  const id = normalizeIdempotencyKey(form.get("sourceDraftId"));
  const version = form.get("sourceDraftVersion");
  if (
    !id ||
    !validDraftVersion(version) ||
    form.get("creationIdempotencyKey") !== id
  )
    return draftChanged;
  const current = await readDraftVersion(db, userId, id);
  if (current === undefined)
    return { error: "Could not check the latest draft. Please try again." };
  if (current === version) return null;
  // Recover an already completed publish without handing a missing source
  // back to the create path. A later deletion must never cause a fresh insert.
  const prior = await db
    .from("projects")
    .select("id,workflow_status")
    .eq("creator_id", userId)
    .eq("creation_idempotency_key", id)
    .maybeSingle();
  if (
    !prior.error &&
    prior.data?.id &&
    prior.data.workflow_status === "published"
  )
    return {
      success: true,
      id: prior.data.id as string,
      alreadyPublished: true,
      reusedExistingAttempt: true,
      requiresWaiverPublication: false,
    } as const;
  return draftChanged;
}
