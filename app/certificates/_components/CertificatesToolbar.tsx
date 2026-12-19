"use client";

import { ArrowDown, ArrowUp, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { recordLabels, type Filters, type SortKey } from "./certificate-hours";

export function CertificatesToolbar({
  filters,
  hydrated,
  hasUnverified,
  onChange,
  sortBy,
  direction,
  onSortChange,
  onReverse,
  problem,
}: {
  filters: Filters;
  hydrated: boolean;
  hasUnverified: boolean;
  onChange: (next: Filters) => void;
  sortBy: SortKey;
  direction: "asc" | "desc";
  onSortChange: (key: SortKey) => void;
  onReverse: () => void;
  problem: string | null;
}) {
  return (
    <fieldset
      disabled={!hydrated}
      aria-label="Find service records"
      className="grid min-w-0 grid-cols-1 gap-3"
    >
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(12rem,1fr)_11rem_10rem_13rem]">
        <InputGroup className="min-w-0">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            placeholder="Project, organizer or location"
            aria-label="Search certificates"
            value={filters.search}
            onChange={(event) =>
              onChange({ ...filters, search: event.currentTarget.value })
            }
          />
        </InputGroup>
        <NativeSelect
          className="w-full min-w-0"
          aria-label="Record type"
          value={filters.kind}
          onChange={(event) =>
            onChange({
              ...filters,
              kind: event.currentTarget.value as Filters["kind"],
            })
          }
        >
          <NativeSelectOption value="all">All records</NativeSelectOption>
          {Object.entries(recordLabels)
            .filter(([kind]) => kind !== "unknown" || hasUnverified)
            .map(([value, label]) => (
              <NativeSelectOption key={value} value={value}>
                {label}
              </NativeSelectOption>
            ))}
        </NativeSelect>
        <NativeSelect
          className="w-full min-w-0"
          aria-label="Filter by service date"
          value={filters.period}
          onChange={(event) =>
            onChange({
              ...filters,
              period: event.currentTarget.value as Filters["period"],
            })
          }
        >
          <NativeSelectOption value="all">All time</NativeSelectOption>
          <NativeSelectOption value="6months">Last 6 months</NativeSelectOption>
          <NativeSelectOption value="year">Last 12 months</NativeSelectOption>
          <NativeSelectOption value="custom">Custom dates</NativeSelectOption>
        </NativeSelect>
        <div className="flex min-w-0 gap-2">
          <NativeSelect
            className="min-w-0 flex-1"
            aria-label="Sort certificates"
            value={sortBy}
            onChange={(event) =>
              onSortChange(event.currentTarget.value as SortKey)
            }
          >
            <NativeSelectOption value="date">Service date</NativeSelectOption>
            <NativeSelectOption value="issued">Issue date</NativeSelectOption>
            <NativeSelectOption value="hours">Hours</NativeSelectOption>
            <NativeSelectOption value="name">Project name</NativeSelectOption>
          </NativeSelect>
          <Button
            variant="outline"
            size="icon"
            aria-label={
              direction === "asc" ? "Sort descending" : "Sort ascending"
            }
            onClick={onReverse}
          >
            {direction === "asc" ? (
              <ArrowUp aria-hidden="true" />
            ) : (
              <ArrowDown aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>
      {filters.period === "custom" ? (
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 sm:max-w-md">
          {(["start", "end"] as const).map((bound) => (
            <div key={bound} className="grid min-w-0 gap-1.5">
              <Label htmlFor={"cert-" + bound}>
                {bound === "start" ? "Start date" : "End date"}
              </Label>
              <Input
                id={"cert-" + bound}
                className="block min-w-0 max-w-full"
                type="date"
                value={filters[bound]}
                aria-describedby={problem ? "certificate-dates" : undefined}
                onChange={(event) =>
                  onChange({ ...filters, [bound]: event.currentTarget.value })
                }
              />
            </div>
          ))}
        </div>
      ) : null}
      {problem ? (
        <p
          id="certificate-dates"
          role="alert"
          className="text-muted-foreground text-sm"
        >
          {problem}
        </p>
      ) : null}
    </fieldset>
  );
}
