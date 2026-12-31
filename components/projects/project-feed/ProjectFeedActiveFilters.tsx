"use client";

import { X } from "lucide-react";

import { Button } from "@/components/ui/button";

import { discovery } from "@/lib/i18n/discovery";
import type { Locale } from "@/lib/i18n/locale";
import type { ProjectFeedFilterProps } from "./types";

/** A removable chip: the whole chip is the 36px press target. */
function FilterChip({
  locale,
  label,
  onRemove,
}: {
  locale: Locale;
  label: string;
  onRemove: () => void;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-9 max-w-full sm:h-8"
      aria-label={discovery[locale].remove(label)}
      onClick={onRemove}
    >
      <span className="truncate">{label}</span>
      <X data-icon="inline-end" aria-hidden="true" />
    </Button>
  );
}

export function ProjectFeedActiveFilters(props: ProjectFeedFilterProps) {
  const {
    locale = "en",
    debouncedSearchTerm,
    setSearchTerm,
    eventTypeFilter,
    setEventTypeFilter,
    dateFilter,
    setDateFilter,
    volunteersSort,
    setVolunteersSort,
    dateSort,
    setDateSort,
    activeFilterCount,
    dateFilterLabel,
    clearAllFilters,
  } = props;

  if (activeFilterCount === 0) return null;
  const copy = discovery[locale];

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {debouncedSearchTerm && (
        <FilterChip
          locale={locale}
          label={`“${debouncedSearchTerm}”`}
          onRemove={() => setSearchTerm("")}
        />
      )}

      {eventTypeFilter && (
        <FilterChip
          locale={locale}
          label={copy.eventTypes[eventTypeFilter]}
          onRemove={() => setEventTypeFilter(undefined)}
        />
      )}

      {dateFilter?.from && (
        <FilterChip
          locale={locale}
          label={dateFilterLabel ?? copy.dateRange}
          onRemove={() => setDateFilter(undefined)}
        />
      )}

      {dateSort && (
        <FilterChip
          locale={locale}
          label={copy.dates[dateSort]}
          onRemove={() => setDateSort(undefined)}
        />
      )}

      {volunteersSort && (
        <FilterChip
          locale={locale}
          label={copy.volunteers[volunteersSort]}
          onRemove={() => setVolunteersSort(undefined)}
        />
      )}

      {activeFilterCount > 1 && (
        <Button
          variant="ghost"
          size="sm"
          className="h-9 sm:h-8"
          onClick={clearAllFilters}
        >
          {copy.clear}
        </Button>
      )}
    </div>
  );
}
