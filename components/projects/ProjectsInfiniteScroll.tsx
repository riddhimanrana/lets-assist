"use client";
import { safeConsole } from "@/lib/safe-console";

import React, {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from "react";
import { useInView } from "react-intersection-observer";
import { ProjectViewToggle } from "./ProjectViewToggle";
import { ProjectCardSkeleton } from "./ProjectCardSkeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { ArrowUp } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { ProjectFeedMessage } from "./project-feed/ProjectFeedMessage";
import { DateRange } from "@daypicker/react";
import { discovery } from "@/lib/i18n/discovery";
import {
  registerDiscoveryFilters,
  takeDiscoveryFilters,
} from "@/lib/i18n/discovery-switch";
import { localizedHref, type Locale } from "@/lib/i18n/locale";
import { formatFeedDateRange } from "./project-feed/ProjectFeedDatePicker";
import { ProjectsMapView } from "./ProjectsMapView";
import {
  observeProjectFeedPageLifecycle,
  shouldReportProjectFeedFailure,
} from "./project-feed-lifecycle";
import { ProjectFeedFilters } from "./project-feed/ProjectFeedFilters";
import { filterAndSortProjects } from "./project-feed/project-feed-filtering";
import type { ProjectFeedView, ProjectWithSignups } from "./project-feed/types";
import { ProjectFeedEmpty } from "@/components/home/ProjectFeedEmpty";

class ProjectFeedHttpError extends Error {
  constructor(readonly status: number) {
    super(`Failed to load projects (${status})`);
  }
}

export const ProjectsInfiniteScroll: React.FC<{
  demoEnabled?: boolean;
  locale?: Locale;
}> = ({ locale = "en", demoEnabled = false }) => {
  const copy = discovery[locale];
  const limit = 20;
  const [searchTerm, setSearchTerm] = useState("");
  const [eventTypeFilter, setEventTypeFilter] = useState<
    ProjectWithSignups["event_type"] | undefined
  >(undefined);
  const [dateFilter, setDateFilter] = useState<DateRange | undefined>(
    undefined,
  );
  const [volunteersSort, setVolunteersSort] = useState<
    "asc" | "desc" | undefined
  >(undefined);
  const [dateSort, setDateSort] = useState<"asc" | "desc" | undefined>(
    undefined,
  );
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState("");
  const [isClientReady, setIsClientReady] = useState(false);
  const [view, setView] = useState<ProjectFeedView>("card");
  const [projectsData, setProjectsData] = useState<ProjectWithSignups[]>([]);
  const [isSuccess, setIsSuccess] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isValidating, setIsValidating] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const latestRequestIdRef = useRef(0);
  const activeRequestAbortRef = useRef<AbortController | null>(null);
  const pageTeardownRef = useRef(false);

  useEffect(() => {
    if (window.location.pathname === localizedHref("/projects", locale)) {
      const filters = takeDiscoveryFilters(locale);
      if (filters) {
        setSearchTerm(filters.searchTerm);
        setDebouncedSearchTerm(filters.searchTerm);
        setEventTypeFilter(filters.eventTypeFilter);
        setDateFilter(filters.dateFilter);
        setDateSort(filters.dateSort);
        setVolunteersSort(filters.volunteersSort);
      }
    }
    setIsClientReady(true);
  }, [locale]);

  useEffect(() => {
    if (window.location.pathname !== localizedHref("/projects", locale)) return;
    return registerDiscoveryFilters({
      searchTerm,
      eventTypeFilter,
      dateFilter,
      dateSort,
      volunteersSort,
    });
  }, [
    locale,
    searchTerm,
    eventTypeFilter,
    dateFilter,
    dateSort,
    volunteersSort,
  ]);

  // Debounce search term to reduce API calls
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchTerm(searchTerm);
    }, 300);

    return () => clearTimeout(timer);
  }, [searchTerm]);

  const fetchProjectsPage = useCallback(
    async (offset: number, mode: "replace" | "append" = "append") => {
      const requestId = ++latestRequestIdRef.current;
      activeRequestAbortRef.current?.abort();
      pageTeardownRef.current = false;
      const abortController = new AbortController();
      activeRequestAbortRef.current = abortController;

      if (mode === "replace") {
        setIsLoading(true);
        setHasMore(true);
        setIsSuccess(false);
      }

      setIsValidating(true);
      setHasError(false);
      setErrorStatus(null);

      const params = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
        status: "upcoming",
      });

      if (debouncedSearchTerm) {
        params.set("search", debouncedSearchTerm);
      }

      if (eventTypeFilter) {
        params.set("eventType", eventTypeFilter);
      }

      try {
        const response = await fetch(`/api/projects?${params.toString()}`, {
          cache: "no-store",
          credentials: "same-origin",
          signal: abortController.signal,
        });

        if (!response.ok) {
          throw new ProjectFeedHttpError(response.status);
        }

        const nextProjects = (await response.json()) as ProjectWithSignups[];

        if (requestId !== latestRequestIdRef.current) {
          return;
        }

        setProjectsData((currentProjects) =>
          mode === "replace"
            ? nextProjects
            : [...currentProjects, ...nextProjects],
        );
        setHasMore(nextProjects.length === limit);
        setIsSuccess(true);
      } catch (fetchError) {
        if (
          !shouldReportProjectFeedFailure({
            signalAborted: abortController.signal.aborted,
            pageTearingDown: pageTeardownRef.current,
            isLatestRequest: requestId === latestRequestIdRef.current,
          })
        ) {
          return;
        }

        safeConsole.error("Error loading project feed:", fetchError);
        setErrorStatus(
          fetchError instanceof ProjectFeedHttpError ? fetchError.status : null,
        );
        setHasError(true);

        if (mode === "replace") {
          setProjectsData([]);
          setHasMore(false);
        }
      } finally {
        if (activeRequestAbortRef.current === abortController) {
          activeRequestAbortRef.current = null;
        }
        if (requestId === latestRequestIdRef.current) {
          setIsLoading(false);
          setIsValidating(false);
        }
      }
    },
    [debouncedSearchTerm, eventTypeFilter, limit],
  );

  useEffect(() => {
    if (!isClientReady) return;
    setProjectsData([]);
    void fetchProjectsPage(0, "replace");

    return () => {
      latestRequestIdRef.current += 1;
      activeRequestAbortRef.current?.abort();
      activeRequestAbortRef.current = null;
    };
  }, [fetchProjectsPage, isClientReady]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    return observeProjectFeedPageLifecycle({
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
    });
  }, [fetchProjectsPage]);

  const { ref, inView } = useInView({
    threshold: 0.1,
    rootMargin: "100px",
  });

  const allProjects = projectsData;
  const sortedProjects = useMemo(
    () =>
      filterAndSortProjects({
        projects: allProjects,
        dateFilter,
        volunteersSort,
        dateSort,
      }),
    [allProjects, dateFilter, volunteersSort, dateSort],
  );

  // A sparse date filter can leave the bottom of the list in view even
  // after a match. Pause after two more pages add no visible results.
  const pausePaging = useMemo(() => {
    if (allProjects.length < 3 * limit) return false;
    const visible = new Set(sortedProjects);
    return !allProjects
      .slice(-2 * limit)
      .some((project) => visible.has(project));
  }, [allProjects, sortedProjects, limit]);
  const needsDateMatches =
    Boolean(dateFilter?.from) && sortedProjects.length === 0 && isSuccess;
  const manualPaging = pausePaging || needsDateMatches || view === "map";
  const autoLoad =
    !pausePaging && (needsDateMatches || (inView && view !== "map"));
  useEffect(() => {
    if (autoLoad && hasMore && !hasError && !isValidating && !isLoading) {
      void fetchProjectsPage(projectsData.length);
    }
  }, [
    autoLoad,
    hasMore,
    hasError,
    isValidating,
    isLoading,
    fetchProjectsPage,
    projectsData.length,
  ]);

  const showInitialSkeleton = isLoading && sortedProjects.length === 0;

  // Count active filters
  const activeFilterCount = useMemo(
    () =>
      [
        debouncedSearchTerm ? 1 : 0,
        eventTypeFilter ? 1 : 0,
        dateFilter?.from ? 1 : 0,
        volunteersSort ? 1 : 0,
        dateSort ? 1 : 0,
      ].reduce((a, b) => a + b, 0),
    [
      debouncedSearchTerm,
      eventTypeFilter,
      dateFilter,
      volunteersSort,
      dateSort,
    ],
  );

  const dateFilterLabel = formatFeedDateRange(dateFilter, locale, true);

  const clearAllFilters = () => {
    setSearchTerm("");
    setEventTypeFilter(undefined);
    setDateFilter(undefined);
    setVolunteersSort(undefined);
    setDateSort(undefined);
  };

  // Loading skeletons
  if (showInitialSkeleton) {
    return (
      <div aria-busy="true" role="status" aria-label={copy.loading}>
        <div className="mb-6 flex flex-col gap-2 md:flex-row md:items-center">
          <Skeleton className="h-9 w-full md:w-72 lg:w-80" />
          <Skeleton className="h-9 w-full md:w-36" />
          <Skeleton className="hidden h-9 w-56 md:ml-auto md:block" />
        </div>

        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <ProjectCardSkeleton key={`project-skeleton-${i}`} />
          ))}
        </div>
      </div>
    );
  }

  if (hasError && !isLoading && allProjects.length === 0) {
    if (demoEnabled) {
      return (
        <ProjectFeedEmpty
          className="p-6 sm:p-12"
          state={
            errorStatus === 401 || errorStatus === 403 ? "restricted" : "error"
          }
          onRetry={() => {
            void fetchProjectsPage(0, "replace");
          }}
        />
      );
    }
    return (
      <ProjectFeedMessage
        locale={locale}
        state="error"
        onRetry={() => void fetchProjectsPage(0, "replace")}
      />
    );
  }

  // Empty state when no projects match filters
  if (isSuccess && !hasMore && sortedProjects.length === 0) {
    return (
      <>
        <ProjectFeedFilters
          locale={locale}
          searchTerm={searchTerm}
          setSearchTerm={setSearchTerm}
          debouncedSearchTerm={debouncedSearchTerm}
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
          dateFilterLabel={dateFilterLabel}
          clearAllFilters={clearAllFilters}
        />

        {demoEnabled ? (
          <ProjectFeedEmpty
            className="p-6 sm:p-12"
            state={activeFilterCount > 0 ? "filtered" : "empty"}
            onClear={clearAllFilters}
          />
        ) : (
          <ProjectFeedMessage
            locale={locale}
            state={activeFilterCount > 0 ? "filtered" : "empty"}
            onClear={clearAllFilters}
          />
        )}
      </>
    );
  }

  // Normal view with projects
  return (
    <div>
      <ProjectFeedFilters
        locale={locale}
        searchTerm={searchTerm}
        setSearchTerm={setSearchTerm}
        debouncedSearchTerm={debouncedSearchTerm}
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
        dateFilterLabel={dateFilterLabel}
        clearAllFilters={clearAllFilters}
      />

      {/* Only render when client is ready to avoid hydration mismatch */}
      {isClientReady && sortedProjects.length > 0 && view !== "map" && (
        <div data-tour-id="home-project-list">
          <ProjectViewToggle
            locale={locale}
            projects={sortedProjects}
            onVolunteerSortChange={setVolunteersSort}
            volunteerSort={volunteersSort}
            view={view}
            onViewChangeAction={setView}
          />
        </div>
      )}

      {/* Map View */}
      {isClientReady && sortedProjects.length > 0 && view === "map" && (
        <ProjectsMapView locale={locale} projects={sortedProjects} />
      )}

      {/* Loading indicator at the bottom */}
      {hasMore && (
        <div
          className="flex min-h-16 flex-wrap items-center justify-center gap-2"
          ref={manualPaging ? undefined : ref}
        >
          {isValidating ? (
            <p
              className="text-muted-foreground flex items-center gap-2 text-sm"
              role="status"
            >
              <Spinner aria-hidden="true" aria-label={undefined} />
              {copy.loadingMore}
            </p>
          ) : hasError ? (
            <>
              <span role="alert">{copy.loadError}</span>
              <Button
                variant="outline"
                onClick={() => void fetchProjectsPage(projectsData.length)}
              >
                {copy.retry}
              </Button>
            </>
          ) : manualPaging && !autoLoad ? (
            <Button
              variant="outline"
              onClick={() => void fetchProjectsPage(projectsData.length)}
            >
              {copy.loadMore}
            </Button>
          ) : null}
        </div>
      )}

      {/* Show end of results message when we've reached the end */}
      {/* Only after a full page of results: a short list never scrolled. */}
      {!hasMore && sortedProjects.length >= limit && view !== "map" && (
        <div className="text-muted-foreground flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-8 text-sm">
          <p>{copy.allSeen}</p>
          <Button
            variant="ghost"
            size="sm"
            className="h-9"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({
                top: 0,
                behavior: "smooth",
              });
            }}
          >
            <ArrowUp data-icon="inline-start" aria-hidden="true" />
            {copy.backToTop}
          </Button>
        </div>
      )}
    </div>
  );
};
