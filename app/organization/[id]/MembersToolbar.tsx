"use client";

import { useId, useState } from "react";
import { Download, Loader2, Search, SlidersHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import type {
  MemberHoursPeriod,
  MemberRoleFilter,
  MemberStatusFilter,
} from "./members-shared";

const ROLE_FILTER_LABELS: Record<MemberRoleFilter, string> = {
  all: "All roles",
  admin: "Admin",
  staff: "Staff",
  member: "Member",
};

const STATUS_FILTER_LABELS: Record<MemberStatusFilter, string> = {
  all: "Any status",
  active: "Active",
  inactive: "Inactive",
};

export function MembersToolbar({
  search,
  onSearchChange,
  roleFilter,
  onRoleFilterChange,
  showStatusFilter,
  statusFilter,
  onStatusFilterChange,
  showHoursControls,
  dateRange,
  onDateRangeChange,
  isExporting,
  exportDisabled,
  onExportHours,
}: {
  search: string;
  onSearchChange: (value: string) => void;
  roleFilter: MemberRoleFilter;
  onRoleFilterChange: (value: MemberRoleFilter) => void;
  showStatusFilter: boolean;
  statusFilter: MemberStatusFilter;
  onStatusFilterChange: (value: MemberStatusFilter) => void;
  showHoursControls: boolean;
  dateRange: MemberHoursPeriod;
  onDateRangeChange: (value: MemberHoursPeriod) => void;
  isExporting: boolean;
  exportDisabled: boolean;
  onExportHours: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const count =
    Number(roleFilter !== "all") +
    Number(showStatusFilter && statusFilter !== "all") +
    Number(Boolean(dateRange?.from));
  return (
    <div className="grid min-w-0 gap-3 lg:flex lg:flex-wrap lg:items-center">
      <div className="flex min-w-0 gap-2">
        <InputGroup className="min-w-0 flex-1 lg:w-72 lg:flex-none">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search members"
            placeholder={
              showStatusFilter ? "Search by name or email" : "Search members"
            }
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </InputGroup>
        <Button
          variant="outline"
          className="shrink-0 sm:hidden"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setExpanded((value) => !value)}
        >
          <SlidersHorizontal data-icon="inline-start" aria-hidden="true" />
          Filters{count ? ` (${count})` : ""}
        </Button>
      </div>
      <div
        id={panelId}
        className={`${expanded ? "flex" : "hidden"} min-w-0 flex-1 flex-wrap items-center gap-2 sm:flex`}
      >
        <div className="flex w-full gap-2 sm:w-auto">
          <Select
            value={roleFilter}
            onValueChange={(value) =>
              value && onRoleFilterChange(value as MemberRoleFilter)
            }
          >
            <SelectTrigger
              aria-label="Filter by role"
              className="min-w-0 flex-1 sm:w-36 sm:flex-none"
            >
              <SelectValue>{ROLE_FILTER_LABELS[roleFilter]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {Object.entries(ROLE_FILTER_LABELS).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {showStatusFilter && (
            <Select
              value={statusFilter}
              onValueChange={(value) =>
                value && onStatusFilterChange(value as MemberStatusFilter)
              }
            >
              <SelectTrigger
                aria-label="Filter by status"
                className="min-w-0 flex-1 sm:w-36 sm:flex-none"
              >
                <SelectValue>{STATUS_FILTER_LABELS[statusFilter]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {Object.entries(STATUS_FILTER_LABELS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        {showHoursControls && (
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:grow">
            <span className="text-muted-foreground text-sm whitespace-nowrap">
              Hours period
            </span>
            <DateRangePicker
              value={dateRange}
              onChange={onDateRangeChange}
              placeholder={dateRange?.from ? undefined : "Lifetime"}
              showQuickSelect={true}
              className="min-w-0 sm:w-auto"
            />
            <Button
              variant="outline"
              className="sm:ml-auto"
              onClick={onExportHours}
              disabled={isExporting || exportDisabled}
            >
              {isExporting ? (
                <Loader2 data-icon="inline-start" className="animate-spin" />
              ) : (
                <Download data-icon="inline-start" />
              )}
              Export hours
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
