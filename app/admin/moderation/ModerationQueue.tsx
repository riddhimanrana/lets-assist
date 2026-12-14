"use client";

import { CircleCheck } from "lucide-react";

import { SectionHeader } from "@/components/layout/PageHeader";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

/**
 * One moderation queue: a heading, the status filter, and the table for the
 * chosen status. Reports and AI flags share this frame so their toolbars and
 * tables line up on the same edges.
 */
export function ModerationQueue<Filter extends string>({
  title,
  description,
  filter,
  filters,
  onFilterChange,
  isLoading,
  isEmpty,
  error,
  onRetry,
  page,
  hasMore,
  onPageChange,
  emptyTitle,
  emptyDescription,
  children,
}: {
  title: string;
  description: React.ReactNode;
  filter: Filter;
  filters: Array<{ value: Filter; label: string }>;
  onFilterChange: (next: Filter) => void;
  isLoading: boolean;
  isEmpty: boolean;
  error: boolean;
  onRetry: () => void;
  page: number;
  hasMore: boolean;
  onPageChange: (page: number) => void;
  emptyTitle: string;
  emptyDescription: string;
  children: React.ReactNode;
}) {
  return (
    <section className="grid min-w-0 gap-4">
      <SectionHeader title={title} description={description} />

      <Tabs
        value={filter}
        onValueChange={(value) => onFilterChange(value as Filter)}
      >
        <TabsList className="h-auto max-w-full flex-wrap justify-start">
          {filters.map((option) => (
            <TabsTrigger key={option.value} value={option.value}>
              {option.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {isLoading ? (
        <div className="grid gap-3" aria-busy="true" aria-label="Loading queue">
          <Skeleton className="motion-reduce:animate-none h-9 w-full max-w-sm" />
          <div className="divide-y rounded-lg border">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="flex items-center gap-4 p-4">
                <div className="grid flex-1 gap-2">
                  <Skeleton className="motion-reduce:animate-none h-4 w-1/2" />
                  <Skeleton className="motion-reduce:animate-none h-3 w-1/3" />
                </div>
                <Skeleton className="motion-reduce:animate-none h-5 w-16" />
                <Skeleton className="motion-reduce:animate-none h-9 w-24" />
              </div>
            ))}
          </div>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="grid justify-items-start gap-3 rounded-lg border p-4"
        >
          This queue could not be loaded.
          <Button variant="outline" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : isEmpty ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia>
              <CircleCheck
                className="text-muted-foreground size-5"
                aria-hidden="true"
              />
            </EmptyMedia>
            <EmptyTitle className="text-base">{emptyTitle}</EmptyTitle>
            <EmptyDescription>{emptyDescription}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        children
      )}
      {(isLoading || hasMore || page > 0) && (
        <nav
          aria-label={title + " pages"}
          className="flex flex-wrap items-center justify-between gap-2"
        >
          <Button
            variant="outline"
            aria-disabled={isLoading || page === 0}
            className="aria-disabled:opacity-50"
            onClick={() => {
              if (!isLoading && page > 0) onPageChange(page - 1);
            }}
          >
            Previous
          </Button>
          <span
            aria-live="polite"
            aria-atomic="true"
            className="text-sm tabular-nums"
          >
            {isLoading
              ? "Loading…"
              : error
                ? "Unavailable"
                : "Page " + (page + 1)}
          </span>
          <Button
            variant="outline"
            aria-disabled={isLoading || !hasMore}
            className="aria-disabled:opacity-50"
            onClick={() => {
              if (!isLoading && hasMore) onPageChange(page + 1);
            }}
          >
            Next
          </Button>
        </nav>
      )}
    </section>
  );
}
