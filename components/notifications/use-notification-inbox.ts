"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createNotificationInbox,
  notificationPage,
  refreshLimit,
} from "./notification-inbox-query";
import type { Notification } from "./notification-format";

export function useNotificationInbox({
  client,
  owner,
  refreshTrigger,
  readChanges,
}: {
  client: Pick<SupabaseClient, "from">;
  owner: string | undefined;
  refreshTrigger: number;
  readChanges?: ReadonlyMap<string, boolean>;
}) {
  const [state, setState] = useState<{
    rows: Notification[];
    more: boolean;
    error: boolean;
    loading: boolean;
    owner: string;
  }>();
  const inbox = useRef<ReturnType<typeof createNotificationInbox> | null>(null);
  const fetchNextPage = useCallback(() => {
    void inbox.current?.next();
  }, []);
  useEffect(() => {
    if (!owner) {
      setState(undefined);
      return;
    }
    const current = createNotificationInbox(
      (after, signal, limit) =>
        notificationPage(
          client,
          owner,
          after,
          signal,
          window.location.origin,
          limit,
        ),
      (result) => setState({ ...result, owner }),
    );
    inbox.current = current;
    void current.next();
    return () => {
      inbox.current = null;
      current.close();
    };
  }, [owner, client]);
  const lastRefresh = useRef(refreshTrigger);
  useEffect(() => {
    if (lastRefresh.current !== refreshTrigger) {
      lastRefresh.current = refreshTrigger;
      void inbox.current?.refresh(readChanges);
    }
  }, [refreshTrigger, readChanges]);
  const current = owner && state?.owner === owner ? state : undefined;
  return {
    rows: current?.rows ?? [],
    hasCachedTail: (current?.rows.length ?? 0) > refreshLimit,
    isLoading: !current || (current.loading && !current.rows.length),
    hasMore: Boolean(current?.more && !current.error),
    fetching: current?.loading ?? false,
    hasError: current?.error ?? false,
    fetchNextPage,
  };
}
