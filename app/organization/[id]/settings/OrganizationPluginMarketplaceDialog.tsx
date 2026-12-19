"use client";

import { Search } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { ItemGroup } from "@/components/ui/item";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { OrganizationPluginAdminSetting } from "@/types";
import type {
  MarketplaceFilter,
  PluginRowActions,
} from "./organization-plugin-helpers";
import { pluginCatalog } from "./organization-plugin-status";
import {
  AvailablePluginRow,
  InstalledPluginRow,
} from "./OrganizationPluginRows";

const filters = [
  ["all", "All"],
  ["installed", "Installed"],
  ["available", "Available"],
  ["updates", "Updates"],
] as const;
const headings = {
  available: "Available to install",
  installed: "Installed",
  updates: "Version updates",
  unavailable: "Currently unavailable",
};

export function OrganizationPluginMarketplaceDialog({
  open,
  onOpenChange,
  plugins,
  actions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plugins: OrganizationPluginAdminSetting[];
  actions: PluginRowActions;
}) {
  const searchInput = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<MarketplaceFilter>("all");
  const groups = useMemo(
    () => pluginCatalog(plugins, search),
    [plugins, search],
  );
  const sections: (keyof typeof headings)[] =
    filter === "all" ? ["available", "installed", "unavailable"] : [filter];
  const count = groups[filter].length;
  const canReset = search !== "" || filter !== "all";
  const reset = () => {
    setSearch("");
    setFilter("all");
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <DialogHeader className="shrink-0 pt-6 pr-14 pb-3 pl-6">
          <DialogTitle>Plugin marketplace</DialogTitle>
        </DialogHeader>
        <div className="grid min-h-0 min-w-0 gap-6 overflow-y-auto overscroll-contain px-6 pb-6">
          <DialogDescription>
            See what each plugin does and which permissions it needs before
            installing.
          </DialogDescription>
          <div className="grid min-w-0 gap-3">
            <InputGroup>
              <InputGroupAddon>
                <Search aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                ref={searchInput}
                type="search"
                aria-label="Search plugins"
                placeholder="Search names, features or permissions"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </InputGroup>
            <ToggleGroup
              value={[filter]}
              aria-label="Filter plugins"
              onValueChange={(value) => {
                const match = filters.find(([key]) => key === value[0]);
                if (match) setFilter(match[0]);
              }}
              spacing={2}
              className="flex-wrap"
            >
              {filters.map(([key, label]) => (
                <ToggleGroupItem key={key} value={key}>
                  {label}{" "}
                  <span className="tabular-nums">{groups[key].length}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <span role="status" className="sr-only">
              {count} matching {count === 1 ? "plugin" : "plugins"}
            </span>
          </div>
          {count ? (
            sections.map((key) =>
              groups[key].length ? (
                <section key={key} className="grid min-w-0 gap-3">
                  <h3 className="text-sm font-medium">{headings[key]}</h3>
                  <ItemGroup className="gap-3">
                    {groups[key].map((plugin) => {
                      const Row = plugin.installed
                        ? InstalledPluginRow
                        : AvailablePluginRow;
                      return (
                        <Row
                          key={plugin.key}
                          plugin={plugin}
                          actions={actions}
                        />
                      );
                    })}
                  </ItemGroup>
                </section>
              ) : null,
            )
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Search />
                </EmptyMedia>
                <EmptyTitle>
                  {filter === "updates" && !search
                    ? "No updates listed"
                    : "No matching plugins"}
                </EmptyTitle>
                <EmptyDescription>
                  {canReset
                    ? "Clear the search and filters to see all plugins for this group."
                    : "This organization has no plugins in its catalog."}
                </EmptyDescription>
              </EmptyHeader>
              {canReset && (
                <EmptyContent>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      reset();
                      searchInput.current?.focus();
                    }}
                  >
                    Clear filters
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
