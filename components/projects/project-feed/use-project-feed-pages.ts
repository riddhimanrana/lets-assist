"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_DISCOVERY_OFFSET } from "@/lib/projects/discovery-limits";
import { safeConsole } from "@/lib/safe-console";
import {
  observeProjectFeedPageLifecycle,
  shouldReportProjectFeedFailure,
} from "../project-feed-lifecycle";
import type { ProjectWithSignups } from "./types";

export const PROJECT_FEED_PAGE_SIZE = 20;
type FeedPage = {
  query: string;
  projects: ProjectWithSignups[];
  offset: number;
  more: boolean;
  loading: boolean;
  error: "restricted" | "error" | null;
};

function initialPage(query: string): FeedPage {
  return {
    query,
    projects: [],
    offset: 0,
    more: false,
    loading: true,
    error: null,
  };
}

class ProjectFeedHttpError extends Error {
  constructor(readonly status: number) {
    super(`Failed to load projects (${status})`);
  }
}

/** The next offset is a count of server rows, never the deduplicated or
 * filtered card count. Public projects can move across pages between reads. */
export function mergeProjectPage(
  current: ProjectWithSignups[],
  incoming: ProjectWithSignups[],
) {
  const unique = new Map(current.map((project) => [project.id, project]));
  for (const project of incoming) unique.set(project.id, project);
  return [...unique.values()];
}

export function useProjectFeedPages(searchTerm: string, eventType?: string) {
  const params = new URLSearchParams({
    limit: String(PROJECT_FEED_PAGE_SIZE),
    status: "upcoming",
  });
  if (searchTerm) params.set("search", searchTerm);
  if (eventType && eventType !== "all") params.set("eventType", eventType);
  const query = params.toString();

  const [page, setPage] = useState<FeedPage>(() => initialPage(query));
  const latestRequestIdRef = useRef(0);
  const activeRequestAbortRef = useRef<AbortController | null>(null);
  const pageTeardownRef = useRef(false);

  const fetchProjectsPage = useCallback(
    async (offset: number, mode: "replace" | "append" = "append") => {
      if (pageTeardownRef.current || offset > MAX_DISCOVERY_OFFSET) return;
      if (mode === "append" && activeRequestAbortRef.current) return;
      const requestId = ++latestRequestIdRef.current;
      activeRequestAbortRef.current?.abort();
      const abortController = new AbortController();
      activeRequestAbortRef.current = abortController;
      setPage((previous) =>
        mode === "replace"
          ? initialPage(query)
          : { ...previous, loading: true, error: null },
      );
      try {
        const response = await fetch(
          `/api/projects?${query}&offset=${offset}`,
          {
            cache: "no-store",
            credentials: "same-origin",
            signal: abortController.signal,
          },
        );
        if (!response.ok) throw new ProjectFeedHttpError(response.status);
        const next: ProjectWithSignups[] = await response.json();
        if (requestId !== latestRequestIdRef.current) return;
        if (
          !Array.isArray(next) ||
          next.length > PROJECT_FEED_PAGE_SIZE ||
          next.some((project) => !project?.id || typeof project.id !== "string")
        ) {
          throw new Error("Invalid project page.");
        }
        setPage((previous) => ({
          query,
          projects: mergeProjectPage(
            mode === "replace" ? [] : previous.projects,
            next,
          ),
          offset: offset + next.length,
          more: next.length === PROJECT_FEED_PAGE_SIZE,
          loading: false,
          error: null,
        }));
      } catch (fetchError) {
        if (
          !shouldReportProjectFeedFailure({
            signalAborted: abortController.signal.aborted,
            pageTearingDown: pageTeardownRef.current,
            isLatestRequest: requestId === latestRequestIdRef.current,
          })
        )
          return;
        safeConsole.error("Error loading project feed:", fetchError);
        const restricted =
          fetchError instanceof ProjectFeedHttpError &&
          (fetchError.status === 401 || fetchError.status === 403);
        setPage((previous) => ({
          ...previous,
          loading: false,
          error: restricted ? "restricted" : "error",
        }));
      } finally {
        if (activeRequestAbortRef.current === abortController)
          activeRequestAbortRef.current = null;
      }
    },
    [query],
  );

  useEffect(() => {
    void fetchProjectsPage(0, "replace");
    return () => {
      latestRequestIdRef.current += 1;
      activeRequestAbortRef.current?.abort();
      activeRequestAbortRef.current = null;
    };
  }, [fetchProjectsPage]);

  useEffect(
    () =>
      observeProjectFeedPageLifecycle({
        target: window,
        getActiveRequest: () => activeRequestAbortRef.current,
        onTeardown: () => {
          pageTeardownRef.current = true;
          latestRequestIdRef.current += 1;
          activeRequestAbortRef.current = null;
        },
        onPersistedRestore: () => {
          pageTeardownRef.current = false;
          void fetchProjectsPage(0, "replace");
        },
      }),
    [fetchProjectsPage],
  );

  const shown = page.query === query ? page : initialPage(query);
  const capped = shown.more && shown.offset > MAX_DISCOVERY_OFFSET;
  const loadMore = useCallback(() => {
    if (!shown.loading && shown.more && !capped)
      void fetchProjectsPage(shown.offset);
  }, [shown.loading, shown.more, capped, shown.offset, fetchProjectsPage]);
  return {
    ...shown,
    capped,
    loadMore,
    retry: () => {
      if (shown.loading) return;
      if (shown.offset) loadMore();
      else void fetchProjectsPage(0, "replace");
    },
  };
}
