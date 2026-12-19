"use client";

import * as React from "react";
import {
  format,
  subMonths,
  startOfMonth,
  endOfMonth,
  isSameDay,
} from "date-fns";
import { Calendar as CalendarIcon } from "lucide-react";
import { DateRange } from "@daypicker/react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";

interface DateRangePickerProps {
  value?: DateRange | undefined;
  onChange?: (range: DateRange | undefined) => void;
  placeholder?: string;
  className?: string;
  buttonClassName?: string;
  align?: "start" | "center" | "end";
  showQuickSelect?: boolean;
}

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface FormatDateRangeLabelOptions {
  singleDatePrefix?: string;
}

export function formatDateRangeLabel(
  value?: DateRange,
  options: FormatDateRangeLabelOptions = {},
) {
  if (!value?.from) {
    return undefined;
  }

  const startLabel = format(
    value.from,
    (!value.to || isSameDay(value.from, value.to)) &&
      value.from.getFullYear() !== new Date().getFullYear()
      ? "MMM d, yyyy"
      : "MMM d",
  );

  if (value.to && !isSameDay(value.from, value.to)) {
    // A range that crosses a year reads as reversed without the years, and a
    // range in another year needs one to be placed at all.
    const fromYear = value.from.getFullYear();
    const toYear = value.to.getFullYear();
    if (fromYear !== toYear) {
      return `${format(value.from, "MMM d, yyyy")} – ${format(value.to, "MMM d, yyyy")}`;
    }
    const endLabel = format(
      value.to,
      toYear === new Date().getFullYear() ? "MMM d" : "MMM d, yyyy",
    );
    return `${startLabel} – ${endLabel}`;
  }

  return options.singleDatePrefix
    ? `${options.singleDatePrefix} ${startLabel}`
    : startLabel;
}

// A preset is defined once, including the dates used to recognize a custom selection.
export function quickDateRanges(now: Date) {
  const year = now.getFullYear();
  const fall = now.getMonth() >= 7;
  const academicYear = fall ? year : year - 1;
  const last = subMonths(now, 1);
  return [
    { key: "today", label: "Today", range: { from: now, to: now } },
    {
      key: "this-month",
      label: "This month",
      range: { from: startOfMonth(now), to: endOfMonth(now) },
    },
    {
      key: "academic-year",
      label: "This academic year",
      range: {
        from: new Date(academicYear, 7, 1),
        to: new Date(academicYear + 1, 6, 31),
      },
    },
    {
      key: "academic-semester",
      label: "This academic semester",
      range: fall
        ? { from: new Date(year, 7, 1), to: new Date(year, 11, 31) }
        : { from: new Date(year, 0, 1), to: new Date(year, 4, 31) },
    },
    {
      key: "summer",
      label: "Summer",
      range: { from: new Date(year, 5, 1), to: new Date(year, 7, 31) },
    },
    {
      key: "last-month",
      label: "Last month",
      range: { from: startOfMonth(last), to: endOfMonth(last) },
    },
    {
      key: "last-6-months",
      label: "Last 6 months",
      range: { from: subMonths(now, 6), to: now },
    },
    { key: "lifetime", label: "All dates", range: undefined },
  ];
}

export function DateRangePicker({
  value,
  onChange,
  placeholder = "Select date range",
  className,
  buttonClassName,
  align = "start",
  showQuickSelect = false,
}: DateRangePickerProps) {
  const isMobile = useIsMobile();
  const [open, setOpen] = React.useState(false);

  const presets = showQuickSelect ? quickDateRanges(new Date()) : [];
  const selectedPreset = presets.find(
    ({ range }) =>
      range &&
      value?.from &&
      isSameDay(value.from, range.from) &&
      isSameDay(value.to ?? value.from, range.to),
  );
  const handleQuickSelect = (key: string | null) => {
    // Recompute on selection in case the tab stayed open past midnight.
    const preset = quickDateRanges(new Date()).find((item) => item.key === key);
    if (preset) onChange?.(preset.range);
  };

  return (
    <div className={cn("flex flex-col sm:flex-row gap-2 w-full", className)}>
      {showQuickSelect && (
        <Select
          value={selectedPreset?.key ?? ""}
          onValueChange={handleQuickSelect}
        >
          <SelectTrigger
            aria-label="Quick date range"
            className="w-full sm:w-[200px] h-9"
          >
            <SelectValue placeholder="Quick select">
              {selectedPreset?.label ?? "Quick select"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {presets.map((preset) => (
              <SelectItem key={preset.key} value={preset.key}>
                {preset.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              aria-label={
                value?.from
                  ? `Date range: ${formatDateRangeLabel(value)}`
                  : "Select date range"
              }
              variant="outline"
              className={cn(
                "min-w-0 justify-start text-left",
                buttonClassName,
                !value && "text-muted-foreground",
              )}
            >
              <CalendarIcon className="mr-2 h-4 w-4" />
              {value?.from ? (
                formatDateRangeLabel(value)
              ) : (
                <span>{placeholder}</span>
              )}
            </Button>
          }
        />
        <PopoverContent
          className="max-w-[calc(100vw-1rem)] w-auto overflow-x-auto p-0"
          align={align}
          sideOffset={4}
        >
          <Calendar
            mode="range"
            defaultMonth={value?.from}
            selected={value}
            onSelect={onChange}
            numberOfMonths={isMobile ? 1 : 2}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
