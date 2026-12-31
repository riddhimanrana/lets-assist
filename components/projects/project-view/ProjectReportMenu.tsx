"use client";

import { Flag, MoreVertical } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { discovery } from "@/lib/i18n/discovery";
import type { Locale } from "@/lib/i18n/locale";
import { cn } from "@/lib/utils";

/**
 * The overflow menu on a project card or row. It is always visible so it is
 * reachable by touch and keyboard, and it never follows the surrounding link.
 */
export function ProjectReportMenu({
  locale = "en",
  onReport,
  className,
}: {
  onReport: () => void;
  locale?: Locale;
  className?: string;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className={cn("text-muted-foreground", className)}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            <MoreVertical aria-hidden="true" />
            <span className="sr-only">{discovery[locale].menu}</span>
          </Button>
        }
      />
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onReport();
          }}
        >
          <Flag aria-hidden="true" />
          {discovery[locale].report}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
