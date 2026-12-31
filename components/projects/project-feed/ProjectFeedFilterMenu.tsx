"use client";

import { SlidersHorizontal } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { discovery } from "@/lib/i18n/discovery";
import type { EventType } from "@/types";
import type { ProjectFeedFilterProps } from "./types";

/**
 * Event type and the two sort orders, behind one Filters button. `idPrefix`
 * keeps the field ids unique because the phone and desktop toolbars both mount.
 */
export function ProjectFeedFilterMenu({
  locale = "en",
  idPrefix,
  iconOnly = false,
  eventTypeFilter,
  setEventTypeFilter,
  volunteersSort,
  setVolunteersSort,
  dateSort,
  setDateSort,
  activeFilterCount,
  clearAllFilters,
}: ProjectFeedFilterProps & { idPrefix: string; iconOnly?: boolean }) {
  const copy = discovery[locale];
  return (
    <Popover>
      <PopoverTrigger
        nativeButton={true}
        render={
          <Button
            variant="outline"
            size={iconOnly ? "icon" : "default"}
            className="shrink-0"
            aria-label={
              activeFilterCount > 0
                ? copy.applied(activeFilterCount)
                : copy.filters
            }
          >
            <SlidersHorizontal data-icon="inline-start" aria-hidden="true" />
            {iconOnly ? null : copy.filters}
            {activeFilterCount > 0 && !iconOnly ? (
              <Badge variant="secondary" className="tabular-nums">
                {activeFilterCount}
              </Badge>
            ) : null}
          </Button>
        }
      />
      <PopoverContent className="w-80 max-w-[calc(100vw-1rem)]" align="end">
        <PopoverHeader className="flex flex-row items-center justify-between">
          <PopoverTitle>{copy.filters}</PopoverTitle>
          {activeFilterCount > 0 && (
            <Button variant="ghost" size="sm" onClick={clearAllFilters}>
              {copy.clear}
            </Button>
          )}
        </PopoverHeader>

        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel htmlFor={`${idPrefix}-event-type`}>
              {copy.eventType}
            </FieldLabel>
            <Select<EventType | "all">
              value={eventTypeFilter ?? "all"}
              onValueChange={(value) =>
                setEventTypeFilter(
                  value === "all" || !value ? undefined : value,
                )
              }
            >
              <SelectTrigger id={`${idPrefix}-event-type`} className="w-full">
                <SelectValue placeholder={copy.allTypes}>
                  {(eventTypeFilter && copy.eventTypes[eventTypeFilter]) ||
                    copy.allTypes}
                </SelectValue>
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectItem value="all">{copy.allTypes}</SelectItem>
                <SelectItem value="oneTime">
                  {copy.eventTypes.oneTime}
                </SelectItem>
                <SelectItem value="multiDay">
                  {copy.eventTypes.multiDay}
                </SelectItem>
                <SelectItem value="sameDayMultiArea">
                  {copy.eventTypes.sameDayMultiArea}
                </SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel htmlFor={`${idPrefix}-sort-date`}>
              {copy.sortByDate}
            </FieldLabel>
            <Select
              value={dateSort ?? "no-sort"}
              onValueChange={(value) => {
                setDateSort(
                  value === "no-sort" || !value
                    ? undefined
                    : (value as "asc" | "desc"),
                );
                if (value !== "no-sort") {
                  setVolunteersSort(undefined);
                }
              }}
            >
              <SelectTrigger id={`${idPrefix}-sort-date`} className="w-full">
                <SelectValue placeholder={copy.noSort}>
                  {dateSort ? copy.dates[dateSort] : copy.noSort}
                </SelectValue>
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectItem value="no-sort">{copy.noSort}</SelectItem>
                <SelectItem value="desc">{copy.dates.desc}</SelectItem>
                <SelectItem value="asc">{copy.dates.asc}</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel htmlFor={`${idPrefix}-sort-volunteers`}>
              {copy.sortByVolunteers}
            </FieldLabel>
            <Select
              value={volunteersSort ?? "no-sort"}
              onValueChange={(value) => {
                setVolunteersSort(
                  value === "no-sort" || !value
                    ? undefined
                    : (value as "asc" | "desc"),
                );
                if (value !== "no-sort") {
                  setDateSort(undefined);
                }
              }}
            >
              <SelectTrigger
                id={`${idPrefix}-sort-volunteers`}
                className="w-full"
              >
                <SelectValue placeholder={copy.noSort}>
                  {volunteersSort
                    ? copy.volunteers[volunteersSort]
                    : copy.noSort}
                </SelectValue>
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectItem value="no-sort">{copy.noSort}</SelectItem>
                <SelectItem value="desc">{copy.volunteers.desc}</SelectItem>
                <SelectItem value="asc">{copy.volunteers.asc}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </FieldGroup>
      </PopoverContent>
    </Popover>
  );
}
