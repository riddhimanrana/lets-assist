"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInView } from "react-intersection-observer";
import { ArrowUp } from "lucide-react";
import type { DateRange } from "@daypicker/react";

import { ProjectFeedEmpty } from "@/components/home/ProjectFeedEmpty";
import { Button } from "@/components/ui/button";
import { formatDateRangeLabel } from "@/components/ui/date-range-picker";
import { Spinner } from "@/components/ui/spinner";
import { ProjectCardSkeleton } from "./ProjectCardSkeleton";
import { ProjectViewToggle } from "./ProjectViewToggle";
import { ProjectFeedFilters } from "./project-feed/ProjectFeedFilters";
import { filterAndSortProjects } from "./project-feed/project-feed-filtering";
import {
  PROJECT_FEED_PAGE_SIZE,
  useProjectFeedPages,
} from "./project-feed/use-project-feed-pages";
import type { ProjectFeedSort, ProjectFeedView } from "./project-feed/types";
import {
  PROJECT_VIEW_STORAGE_KEY,
  VALID_PROJECT_VIEWS,
} from "./project-view/types";

const ProjectsMapView = dynamic(
  () => import("./ProjectsMapView").then((module) => module.ProjectsMapView),
  {
    ssr: false,
    loading: () => (
      <p role="status" className="py-12 text-center">
        Loading map…
      </p>
    ),
  },
);

function useFeedView() {
  const [view, setView] = useState<ProjectFeedView>("card");
  useEffect(() => {
    try {
      const preferred = window.localStorage.getItem(PROJECT_VIEW_STORAGE_KEY);
      const valid = VALID_PROJECT_VIEWS.find((value) => value === preferred);
      if (valid) setView(valid);
    } catch {
      // Private browsing can disallow storage. Viewing projects still works.
    }
  }, []);
  const change = useCallback((next: ProjectFeedView) => {
    setView(next);
    try {
      window.localStorage.setItem(PROJECT_VIEW_STORAGE_KEY, next);
    } catch {
      // This page can keep its selection without persisting a preference.
    }
  }, []);
  return [view, change] as const;
}

function FeedSkeleton() {
  return (
    <div
      aria-label="Loading projects"
      role="status"
      className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-4"
    >
      {Array.from({ length: 3 }, (_, index) => (
        <ProjectCardSkeleton key={index} />
      ))}
    </div>
  );
}

export function ProjectsInfiniteScroll() {
  const [searchTerm, setSearchTerm] = useState("");
  const [search, setSearch] = useState("");
  const [eventTypeFilter, setEventTypeFilter] = useState<string>();
  const [dateFilter, setDateFilter] = useState<DateRange>();
  const [volunteersSort, setVolunteersSort] = useState<ProjectFeedSort>();
  const [dateSort, setDateSort] = useState<ProjectFeedSort>();
  const [view, setView] = useFeedView();
  const [now, setNow] = useState(() => new Date());

  const trimmed = searchTerm.trim();
  const pendingSearch = search !== trimmed;
  useEffect(() => {
    if (!trimmed) {
      setSearch("");
      return;
    }
    const timer = window.setTimeout(() => setSearch(trimmed), 300);
    return () => window.clearTimeout(timer);
  }, [trimmed]);

  // Refresh clock-sensitive availability on long visits and when returning
  // to the tab, without starting another network request.
  useEffect(() => {
    const update = () => {
      if (!document.hidden) setNow(new Date());
    };
    const timer = window.setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  const { projects, more, loading, capped, error, retry, loadMore } =
    useProjectFeedPages(search, eventTypeFilter);

  const matches = useMemo(
    () =>
      filterAndSortProjects({
        projects,
        dateFilter,
        volunteersSort,
        dateSort,
        now,
      }),
    [projects, dateFilter, volunteersSort, dateSort, now],
  );
  const narrowing = Boolean(trimmed || eventTypeFilter || dateFilter?.from);
  const activeFilterCount = [
    trimmed,
    eventTypeFilter,
    dateFilter?.from,
    volunteersSort,
    dateSort,
  ].filter(Boolean).length;
  const clearAllFilters = () => {
    setSearchTerm("");
    setSearch("");
    setEventTypeFilter(undefined);
    setDateFilter(undefined);
    setVolunteersSort(undefined);
    setDateSort(undefined);
  };

  // Advance once per intersection. Maps, empty filtered pages, and failed
  // appends keep an explicit button instead of triggering a request loop.
  const { ref, inView } = useInView({ threshold: 0.1, rootMargin: "100px" });
  const triggered = useRef(false);
  useEffect(() => {
    if (!inView) {
      triggered.current = false;
      return;
    }
    if (
      triggered.current ||
      !more ||
      capped ||
      error ||
      loading ||
      pendingSearch ||
      !matches.length ||
      view === "map"
    )
      return;
    triggered.current = true;
    loadMore();
  }, [
    inView,
    more,
    capped,
    error,
    loading,
    pendingSearch,
    matches.length,
    view,
    loadMore,
  ]);

  const noRows = !projects.length;
  const noMatches = !matches.length;
  return (
    <div className="min-w-0">
      <ProjectFeedFilters
        searchTerm={searchTerm}
        setSearchTerm={setSearchTerm}
        debouncedSearchTerm={search}
        eventTypeFilter={eventTypeFilter}
        setEventTypeFilter={setEventTypeFilter}
        dateFilter={dateFilter}
        setDateFilter={setDateFilter}
        volunteersSort={volunteersSort}
        setVolunteersSort={setVolunteersSort}
        dateSort={dateSort}
        setDateSort={setDateSort}
        view={view}
        setView={setView}
        activeFilterCount={activeFilterCount}
        dateFilterLabel={formatDateRangeLabel(dateFilter)}
        clearAllFilters={clearAllFilters}
      />

      <div
        data-tour-id="home-project-list"
        aria-busy={loading || pendingSearch}
      >
        {pendingSearch || (loading && noRows) ? (
          <FeedSkeleton />
        ) : error && noRows ? (
          <ProjectFeedEmpty state={error} onRetry={retry} />
        ) : noMatches && !more ? (
          <ProjectFeedEmpty
            state={narrowing ? "filtered" : "empty"}
            onClear={clearAllFilters}
          />
        ) : (
          <>
            {!noMatches && (
              <>
                <p role="status" className="text-muted-foreground mb-3 text-sm">
                  {matches.length} open{" "}
                  {matches.length === 1 ? "project" : "projects"}
                  {more ? " so far" : ""}
                </p>
                {view === "map" ? (
                  <ProjectsMapView
                    projects={matches}
                    onShowList={() => setView("list")}
                  />
                ) : (
                  <ProjectViewToggle
                    projects={matches}
                    volunteerSort={volunteersSort}
                    view={view}
                    onVolunteerSortChange={(sort) => {
                      setVolunteersSort(sort);
                      setDateSort(undefined);
                    }}
                  />
                )}
              </>
            )}

            {more && (
              <div
                ref={ref}
                className="flex flex-col items-center gap-3 rounded-lg py-6 text-center"
              >
                {capped ? (
                  <p role="status">Narrow your search to see more projects.</p>
                ) : error ? (
                  <>
                    <p role="alert">
                      {error === "restricted"
                        ? "You no longer have access to more projects."
                        : "Couldn’t load the next page. Your results are still here."}
                    </p>
                    <Button variant="outline" onClick={retry}>
                      Try again
                    </Button>
                  </>
                ) : (
                  <>
                    {noMatches && !loading && (
                      <p
                        role="status"
                        className="text-muted-foreground text-sm"
                      >
                        No open shifts in these results. More projects are
                        available to check.
                      </p>
                    )}
                    <Button
                      variant="outline"
                      disabled={loading}
                      onClick={() => {
                        triggered.current = true;
                        loadMore();
                      }}
                    >
                      {loading ? (
                        <>
                          <Spinner /> Loading more projects…
                        </>
                      ) : (
                        "Load more projects"
                      )}
                    </Button>
                  </>
                )}
                {noMatches && narrowing && (
                  <Button variant="ghost" onClick={clearAllFilters}>
                    Clear all filters
                  </Button>
                )}
              </div>
            )}
            {!more &&
              projects.length >= PROJECT_FEED_PAGE_SIZE &&
              view !== "map" && (
                <div className="text-muted-foreground flex flex-wrap items-center justify-center gap-x-3 py-8 text-sm">
                  <p>End of results</p>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      window.scrollTo({
                        top: 0,
                        behavior: window.matchMedia(
                          "(prefers-reduced-motion: reduce)",
                        ).matches
                          ? "instant"
                          : "smooth",
                      })
                    }
                  >
                    <ArrowUp data-icon="inline-start" aria-hidden="true" /> Back
                    to top
                  </Button>
                </div>
              )}
          </>
        )}
      </div>
    </div>
  );
}
