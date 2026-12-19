"use client";

import { isSameDay } from "date-fns";
import { Button } from "@/components/ui/button";
import { dateShortcuts, projectDateShortcut } from "./project-feed-filtering";
import type { ProjectFeedFilterProps } from "./types";
import { ProjectFeedActiveFilters } from "./ProjectFeedActiveFilters";
import { ProjectFeedDesktopFilters } from "./ProjectFeedDesktopFilters";
import { ProjectFeedMobileFilters } from "./ProjectFeedMobileFilters";

export function ProjectFeedFilters(props: ProjectFeedFilterProps) {
  return (
    <div className="mb-4 min-w-0">
      <div className="w-full" data-tour-id="home-project-filters">
        <ProjectFeedMobileFilters {...props} />
        <ProjectFeedDesktopFilters {...props} />
      </div>
      <div
        className="mt-2 flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label="Quick dates"
      >
        {dateShortcuts.map((label) => {
          const { from, to } = projectDateShortcut(label);
          if (label === "This weekend" && isSameDay(from, to)) return null;
          const active = Boolean(
            props.dateFilter?.from &&
            isSameDay(props.dateFilter.from, from) &&
            isSameDay(props.dateFilter.to ?? props.dateFilter.from, to),
          );
          return (
            <Button
              key={label}
              variant={active ? "secondary" : "outline"}
              size="sm"
              className="h-9 px-2.5"
              aria-pressed={active}
              onClick={() =>
                props.setDateFilter(
                  active ? undefined : projectDateShortcut(label),
                )
              }
            >
              {label}
            </Button>
          );
        })}
      </div>
      <ProjectFeedActiveFilters {...props} />
    </div>
  );
}
