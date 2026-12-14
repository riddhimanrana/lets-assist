"use client";

import { useCallback, useRef, useState } from "react";
import type { QueuePage } from "./server/queue-page";

export function useQueuePage<Item, Filter extends string>(
  initialItems: Item[],
  initialMore: boolean,
  initialFilter: Filter,
  read: (filter: Filter, page: number) => Promise<QueuePage<Item>>,
) {
  const [state, setState] = useState({
    items: initialItems,
    hasMore: initialMore,
    page: 0,
    filter: initialFilter,
    loading: false,
    error: false,
  });
  const requested = useRef({ filter: initialFilter, page: 0 });

  // Server actions can settle out of order. Only the most recent request
  // owns the visible rows, filter, loading state and any error.
  const load = useCallback(
    async (filter: Filter, page = 0) => {
      const request = { filter, page };
      requested.current = request;
      setState({
        ...request,
        items: [],
        hasMore: false,
        loading: true,
        error: false,
      });
      try {
        const result = await read(filter, page);
        if (!result.data) throw new Error("Queue unavailable");
        if (requested.current === request)
          setState({
            ...request,
            items: result.data,
            hasMore: result.hasMore,
            loading: false,
            error: false,
          });
      } catch {
        if (requested.current === request)
          setState({
            ...request,
            items: [],
            hasMore: false,
            loading: false,
            error: true,
          });
      }
    },
    [read],
  );
  const reload = useCallback(() => {
    const { filter, page } = requested.current;
    return load(filter, page);
  }, [load]);
  return {
    ...state,
    load,
    reload,
    changePage: (page: number) => load(state.filter, page),
  };
}
