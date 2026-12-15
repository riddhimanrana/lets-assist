import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notification } from "./notification-format";
import { resolveNotificationAction } from "./notification-action-url";

const pageSize = 10;
type Cursor = Pick<Notification, "created_at" | "id">;

// Keep microseconds intact. Converting to Date would skip notices written
// within the same millisecond. These values go into PostgREST filter syntax.
function olderThan({ id, created_at: time }: Cursor) {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu.test(id))
    throw new Error("Invalid notification id.");
  if (time === null) return `and(created_at.is.null,id.lt.${id})`;
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/u.test(
      time,
    )
  )
    throw new Error("Invalid notification date.");
  return `created_at.lt.${time},and(created_at.eq.${time},id.lt.${id}),created_at.is.null`;
}

export async function notificationPage(
  db: Pick<SupabaseClient, "from">,
  userId: string,
  after: Cursor | undefined,
  signal: AbortSignal,
  origin: string,
  limit = pageSize,
) {
  if (!userId) throw new Error("Sign in to read notifications.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new Error("Invalid inbox window.");
  const query = db
    .from("notifications")
    .select("id,title,body,type,severity,read,created_at,action_url,data")
    .eq("user_id", userId)
    .order("created_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .limit(limit + 1);
  if (after) query.or(olderThan(after));
  const { data, error } = await query
    .abortSignal(signal)
    .returns<Notification[]>();
  signal.throwIfAborted();
  if (error || !data) throw new Error("Notifications unavailable.");
  const rows = data.slice(0, limit).map((row) => ({
    ...row,
    action_url: resolveNotificationAction(row.action_url, origin)?.href ?? null,
  }));
  return { rows, more: data.length > limit };
}

type Result = {
  rows: Notification[];
  more: boolean;
  loading: boolean;
  error: boolean;
};
type ReadPage = (
  after: Cursor | undefined,
  signal: AbortSignal,
  limit: number,
) => Promise<{ rows: Notification[]; more: boolean }>;

// Each open inbox owns one cursor and at most one request. Abandon the
// entire stream when its viewer, visibility or viewport changes.
export function createNotificationInbox(
  read: ReadPage,
  publish: (result: Result) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let rows: Notification[] = [];
  let more = true;
  let loading = false;
  let pendingRefresh = false;
  let retryRefresh = false;

  async function load(refresh: boolean): Promise<void> {
    if (signal.aborted) return;
    if (loading) {
      pendingRefresh ||= refresh;
      return;
    }
    if (!more && !refresh) return;
    loading = true;
    publish({ rows, more, loading, error: false });
    try {
      // A realtime echo should update the unread dots without discarding
      // earlier pages. Keep the old list mounted until the window is ready.
      const size = refresh ? Math.max(rows.length, pageSize) : pageSize;
      const next = refresh ? [] : [...rows];
      const seen = new Set(next.map((row) => row.id));
      let remaining = size;
      let hasMore;
      do {
        const page = await read(next.at(-1), signal, Math.min(100, remaining));
        if (signal.aborted) return;
        const count = next.length;
        for (const row of page.rows) {
          if (seen.has(row.id)) continue;
          seen.add(row.id);
          next.push(row);
        }
        if (page.more && next.length === count)
          throw new Error("Notification cursor did not advance.");
        hasMore = page.more;
        remaining -= next.length - count;
      } while (refresh && hasMore && remaining > 0);
      rows = next;
      more = hasMore;
      retryRefresh = false;
      publish({ rows, more, loading: false, error: false });
    } catch {
      retryRefresh = refresh;
      if (!signal.aborted) publish({ rows, more, loading: false, error: true });
    } finally {
      loading = false;
      if (pendingRefresh && !signal.aborted) {
        pendingRefresh = false;
        await load(true);
      }
    }
  }

  return {
    next: () => load(retryRefresh),
    refresh: () => load(true),
    close: () => controller.abort(),
  };
}
