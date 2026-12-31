"use client";

import { ProjectFeedDatePicker } from "./ProjectFeedDatePicker";
import { ProjectFeedFilterMenu } from "./ProjectFeedFilterMenu";
import { ProjectFeedSearchField } from "./ProjectFeedSearchField";
import { ProjectFeedViewSwitch } from "./ProjectFeedViewSwitch";
import type { ProjectFeedFilterProps } from "./types";

/** One row from md up: search and dates on the left, view and filters right. */
export function ProjectFeedDesktopFilters(props: ProjectFeedFilterProps) {
  const {
    locale,
    searchTerm,
    setSearchTerm,
    dateFilter,
    setDateFilter,
    view,
    setView,
  } = props;

  return (
    <div className="hidden w-full items-center gap-2 md:flex">
      <ProjectFeedSearchField
        locale={locale}
        searchTerm={searchTerm}
        setSearchTerm={setSearchTerm}
        className="min-w-0 w-72 lg:w-80"
      />
      <ProjectFeedDatePicker
        numberOfMonths={2}
        locale={locale}
        value={dateFilter}
        onChange={setDateFilter}
        className="w-auto shrink-0"
      />
      <div className="ml-auto flex items-center gap-2">
        <ProjectFeedViewSwitch locale={locale} view={view} setView={setView} />
        <ProjectFeedFilterMenu {...props} idPrefix="feed-desktop" />
      </div>
    </div>
  );
}
