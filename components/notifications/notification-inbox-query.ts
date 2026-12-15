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
) {
  if (!userId) throw new Error("Sign in to read notifications.");
  const query = db
    .from("notifications")
    .select("id,title,body,type,severity,read,created_at,action_url,data")
    .eq("user_id", userId)
    .order("created_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .limit(pageSize + 1);
  if (after) query.or(olderThan(after));
  const { data, error } = await query
    .abortSignal(signal)
    .returns<Notification[]>();
  signal.throwIfAborted();
  if (error || !data) throw new Error("Notifications unavailable.");
  const rows = data.slice(0, pageSize).map((row) => ({
    ...row,
    action_url: resolveNotificationAction(row.action_url, origin)?.href ?? null,
  }));
  return { rows, more: data.length > pageSize };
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
) => Promise<{ rows: Notification[]; more: boolean }>;

// Each open inbox owns one cursor and at most one request. Abandon the
// entire stream when its viewer, refresh generation or viewport changes.
export function createNotificationInbox(
  read: ReadPage,
  publish: (result: Result) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let rows: Notification[] = [];
  let more = true;
  let loading = false;
  return {
    async next() {
      if (loading || !more || signal.aborted) return;
      loading = true;
      publish({ rows, more, loading, error: false });
      try {
        const page = await read(rows.at(-1), signal);
        if (signal.aborted) return;
        if (
          page.more &&
          (!page.rows.length || page.rows.at(-1)?.id === rows.at(-1)?.id)
        )
          throw new Error("Notification cursor did not advance.");
        const seen = new Set(rows.map((row) => row.id));
        rows = rows.concat(page.rows.filter((row) => !seen.has(row.id)));
        more = page.more;
        publish({ rows, more, loading: false, error: false });
      } catch {
        if (!signal.aborted)
          publish({ rows, more, loading: false, error: true });
      } finally {
        loading = false;
      }
    },
    close() {
      controller.abort();
    },
  };
}
