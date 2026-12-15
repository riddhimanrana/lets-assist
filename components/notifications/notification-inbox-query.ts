import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notification } from "./notification-format";
import { resolveNotificationAction } from "./notification-action-url";

const pageSize = 10;
const refreshLimit = 100;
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
  if (!Number.isInteger(limit) || limit < 1 || limit > refreshLimit)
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
      // Refresh the recent window once regardless of scroll depth. Only
      // splice a cached tail after a matching boundary. Without overlap,
      // keep paging from the new cursor so a burst cannot create a gap.
      const limit = refresh
        ? Math.min(refreshLimit, Math.max(rows.length, pageSize))
        : pageSize;
      const page = await read(refresh ? undefined : rows.at(-1), signal, limit);
      if (signal.aborted) return;
      const next: Notification[] = refresh ? [] : [...rows];
      const seen = new Set(next.map((row) => row.id));
      const previousLength = next.length;
      for (const row of page.rows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        next.push(row);
      }
      if (page.more && next.length === previousLength)
        throw new Error("Notification cursor did not advance.");
      let hasMore = page.more;
      if (refresh && page.more && rows.length > limit) {
        const boundary = rows.findIndex((row) => row.id === next.at(-1)?.id);
        if (boundary >= 0) {
          const tail = rows
            .slice(boundary + 1)
            .filter((row) => !seen.has(row.id));
          const keep = rows.length - next.length;
          hasMore = more || tail.length > keep || boundary === rows.length - 1;
          next.push(...tail.slice(0, keep));
        }
      }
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
    // A successful owner-wide update covers all unread rows at click time.
    // Preserve later arrivals and never return thousands of IDs over the wire.
    captureMarkAll() {
      const snapshot = new Set(
        rows.filter((row) => !row.read).map((row) => row.id),
      );
      return () => {
        if (signal.aborted || !snapshot.size) return;
        rows = rows.map((row) =>
          !row.read && snapshot.has(row.id) ? { ...row, read: true } : row,
        );
        snapshot.clear();
        // The caller schedules the usual head and badge reconciliation.
        publish({ rows, more, loading, error: false });
      };
    },
    refresh: (changes?: ReadonlyMap<string, boolean>) => {
      if (changes?.size && !signal.aborted) {
        rows = rows.map((item) => {
          const read = changes.get(item.id);
          return read === undefined || read === item.read
            ? item
            : { ...item, read };
        });
      }
      return load(true);
    },
    close: () => controller.abort(),
  };
}
