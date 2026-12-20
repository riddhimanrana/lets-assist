"use client";

import { Download, Loader2, Search } from "lucide-react";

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
  directoryReady,
  onClearFilters,
  statusFilter,
  onStatusFilterChange,
  showHoursControls,
  dateRange,
  onDateRangeChange,
  isExporting,
  canExport,
  onExportHours,
}: {
  search: string;
  onSearchChange: (value: string) => void;
  roleFilter: MemberRoleFilter;
  onRoleFilterChange: (value: MemberRoleFilter) => void;
  showStatusFilter: boolean;
  directoryReady: boolean;
  onClearFilters?: () => void;
  statusFilter: MemberStatusFilter;
  onStatusFilterChange: (value: MemberStatusFilter) => void;
  showHoursControls: boolean;
  dateRange: MemberHoursPeriod;
  onDateRangeChange: (value: MemberHoursPeriod) => void;
  isExporting: boolean;
  canExport: boolean;
  onExportHours: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <InputGroup className="col-span-full sm:max-w-xs">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search members"
            placeholder={
              directoryReady ? "Name, @username or email" : "Name or @username"
            }
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </InputGroup>

        <Select
          value={roleFilter}
          onValueChange={(value) =>
            value && onRoleFilterChange(value as MemberRoleFilter)
          }
        >
          <SelectTrigger
            aria-label="Filter by role"
            className={
              showStatusFilter
                ? "w-full sm:w-36"
                : "col-span-full w-full sm:w-36"
            }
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
            disabled={!directoryReady}
            value={statusFilter}
            onValueChange={(value) =>
              value && onStatusFilterChange(value as MemberStatusFilter)
            }
          >
            <SelectTrigger
              aria-label="Filter by status"
              className="w-full sm:w-36"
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
        {onClearFilters && (
          <Button
            variant="ghost"
            className="col-span-full"
            onClick={onClearFilters}
          >
            Clear filters
          </Button>
        )}
      </div>

      {showHoursControls && (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <span className="text-muted-foreground text-sm whitespace-nowrap">
            Hours by issue date
          </span>
          <DateRangePicker
            value={dateRange}
            onChange={onDateRangeChange}
            placeholder={dateRange?.from ? undefined : "Lifetime"}
            showQuickSelect={true}
            className={
              dateRange?.from
                ? "sm:w-auto"
                : "max-sm:grid max-sm:grid-cols-2 sm:w-auto"
            }
          />
          {dateRange?.from && (
            <Button
              variant="ghost"
              onClick={() => onDateRangeChange(undefined)}
            >
              Clear dates
            </Button>
          )}
          <Button
            variant="outline"
            className="sm:ml-auto"
            onClick={onExportHours}
            disabled={!canExport || isExporting}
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
  );
}
