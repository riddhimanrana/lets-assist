"use client";

import type { DateRange } from "@daypicker/react";
import { es } from "@daypicker/react/locale/es";
import { zhCN } from "@daypicker/react/locale/zh-CN";
import { Calendar as CalendarIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  DateRangePicker,
  formatDateRangeLabel,
} from "@/components/ui/date-range-picker";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { discovery } from "@/lib/i18n/discovery";
import { discoveryDate, discoveryDateRange } from "@/lib/i18n/discovery-dates";
import type { Locale } from "@/lib/i18n/locale";
import { cn } from "@/lib/utils";

export function formatFeedDateRange(
  value: DateRange | undefined,
  locale: Locale,
  forChip = false,
) {
  if (!value?.from) return undefined;
  if (locale === "en") {
    return formatDateRangeLabel(value, {
      singleDatePrefix: forChip ? "From" : undefined,
    });
  }
  const showYear = value.from.getFullYear() !== new Date().getFullYear();
  if (!value.to || value.to.getTime() === value.from.getTime()) {
    return discoveryDate(value.from, locale, showYear);
  }
  return discoveryDateRange(value.from, value.to, locale, showYear);
}

export function ProjectFeedDatePicker({
  locale = "en",
  value,
  onChange,
  className,
  numberOfMonths = 1,
}: {
  locale?: Locale;
  value?: DateRange;
  onChange: (range: DateRange | undefined) => void;
  className?: string;
  numberOfMonths?: 1 | 2;
}) {
  const copy = discovery[locale];
  if (locale === "en") {
    return (
      <DateRangePicker
        value={value}
        onChange={onChange}
        align="start"
        placeholder={copy.anyDate}
        className={className}
      />
    );
  }

  const label = formatFeedDateRange(value, locale);
  return (
    <div className={className}>
      <Popover>
        <PopoverTrigger
          render={
            <Button
              aria-label={label ? copy.selectedRange(label) : copy.selectDates}
              variant="outline"
              className={cn(
                "justify-start text-left",
                !label && "text-muted-foreground",
              )}
            >
              <CalendarIcon aria-hidden="true" className="mr-2 size-4" />
              <span className="truncate">{label ?? copy.anyDate}</span>
            </Button>
          }
        />
        <PopoverContent
          className="w-auto p-0"
          align="start"
          aria-label={copy.selectDates}
        >
          <Calendar
            mode="range"
            locale={locale === "es" ? es : zhCN}
            defaultMonth={value?.from}
            selected={value}
            onSelect={onChange}
            numberOfMonths={numberOfMonths}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
