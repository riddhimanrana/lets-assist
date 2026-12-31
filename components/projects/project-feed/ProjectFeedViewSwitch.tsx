"use client";

import { LayoutGrid, List, Map, Table2 } from "lucide-react";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { discovery } from "@/lib/i18n/discovery";
import { cn } from "@/lib/utils";

import type { ProjectFeedFilterProps, ProjectFeedView } from "./types";

const VIEWS: Array<{
  value: ProjectFeedView;
  icon: typeof LayoutGrid;
}> = [
  { value: "card", icon: LayoutGrid },
  { value: "list", icon: List },
  { value: "table", icon: Table2 },
  { value: "map", icon: Map },
];

const isView = (value: unknown): value is ProjectFeedView =>
  VIEWS.some((option) => option.value === value);

/** One segmented control for the four ways to look at the feed. */
export function ProjectFeedViewSwitch({
  locale = "en",
  view,
  setView,
  className,
}: Pick<ProjectFeedFilterProps, "locale" | "view" | "setView"> & {
  className?: string;
}) {
  const copy = discovery[locale];
  return (
    <ToggleGroup
      aria-label={copy.projectView}
      variant="outline"
      className={cn("shrink-0", className)}
      value={[view]}
      onValueChange={(value) => {
        const nextView = value[0];
        if (isView(nextView)) setView(nextView);
      }}
    >
      {VIEWS.map(({ value, icon: Icon }) => (
        <ToggleGroupItem
          key={value}
          value={value}
          aria-label={copy.views[value]}
          title={copy.views[value]}
          className="px-2.5"
        >
          <Icon aria-hidden="true" />
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
