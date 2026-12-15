import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notification } from "@/components/notifications/notification-format";
import { createNotificationRefreshScheduler } from "./notification-refresh";

type ToastRecord = Pick<
  Notification,
  "id" | "title" | "body" | "severity" | "action_url"
>;
type Event = {
  user_id?: string;
  id?: string;
  read?: boolean;
  displayed?: boolean;
};

// A burst costs one conditional claim, not one update and one count per row.
// A second tab receives only the ids it won. The inbox remains authoritative
// if realtime, an individual claim or the browser toast is unavailable.
export async function claimNotificationToasts(
  db: Pick<SupabaseClient, "from">,
  userId: string,
  ids: string[],
  signal: AbortSignal,
) {
  if (!userId || ids.length === 0 || ids.length > 100) return [];
  const { data, error } = await db
    .from("notifications")
    .update({ displayed: true })
    .eq("user_id", userId)
    .eq("read", false)
    .or("displayed.is.null,displayed.eq.false")
    .in("id", ids)
    .select("id,title,body,severity,action_url")
    .abortSignal(signal)
    .returns<ToastRecord[]>();
  if (error) throw new Error("Notification display state unavailable");
  return data ?? [];
}

export function startNotificationSession({
  db,
  userId,
  onCount,
  onRefresh,
  onToasts,
  onFailure,
}: {
  db: Pick<SupabaseClient, "from" | "channel" | "removeChannel">;
  userId: string;
  onCount: (count: number) => void;
  onRefresh: (changes: ReadonlyMap<string, boolean>) => void;
  onToasts: (notices: ToastRecord[]) => void;
  onFailure: () => void;
}) {
  const controller = new AbortController();
  const { signal } = controller;
  const pending = new Set<string>();
  // Retain only small, owner-checked read receipts between bursts. No
  // notification content leaves the active surface via this handoff.
  let changes = new Map<string, boolean>();
  function remember(id: string, read: boolean) {
    if (changes.size < 1000 || changes.has(id)) changes.set(id, read);
  }
  let revision = 0;
  async function count() {
    const current = revision;
    try {
      const result = await db
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("read", false)
        .abortSignal(signal);
      if (signal.aborted || current !== revision) return;
      if (result.error || result.count === null) throw new Error();
      onCount(result.count);
    } catch {
      if (!signal.aborted) onFailure();
    }
  }
  async function showPending() {
    if (!pending.size) return;
    const ids = Array.from(pending);
    pending.clear();
    try {
      const notices = await claimNotificationToasts(db, userId, ids, signal);
      if (!signal.aborted && notices.length) onToasts(notices);
    } catch {
      if (!signal.aborted) onFailure();
    }
  }
  const scheduler = createNotificationRefreshScheduler(async () => {
    const batch = changes;
    changes = new Map();
    onRefresh(batch);
    await Promise.all([count(), showPending()]);
  });
  const refresh = (ids?: readonly string[]) => {
    if (signal.aborted) return;
    for (const id of ids ?? []) remember(id, true);
    revision++;
    scheduler.schedule();
  };
  const filter = {
    schema: "public",
    table: "notifications",
    filter: `user_id=eq.${userId}`,
  };
  let disconnected = false;
  const channel = db
    .channel(`global-notifications:${userId}`)
    .on(
      "postgres_changes",
      { ...filter, event: "INSERT" },
      ({ new: row }: { new: Event }) => {
        if (signal.aborted || row.user_id !== userId || !row.id) return;
        if (!row.displayed && row.read === false && pending.size < 100)
          pending.add(row.id);
        refresh();
      },
    )
    .on(
      "postgres_changes",
      { ...filter, event: "UPDATE" },
      ({ new: row }: { new: Event }) => {
        if (signal.aborted || row.user_id !== userId) return;
        if (row.id && typeof row.read === "boolean") remember(row.id, row.read);
        refresh();
      },
    )
    .subscribe((status) => {
      if (signal.aborted) return;
      if (status === "SUBSCRIBED") {
        if (disconnected) refresh();
        disconnected = false;
      } else if (
        status === "CHANNEL_ERROR" ||
        status === "TIMED_OUT" ||
        status === "CLOSED"
      ) {
        disconnected = true;
      }
    });
  void count();
  return {
    invalidateCount() {
      revision++;
    },
    refresh,
    close() {
      controller.abort();
      pending.clear();
      changes.clear();
      scheduler.dispose();
      void db.removeChannel(channel);
    },
  };
}
