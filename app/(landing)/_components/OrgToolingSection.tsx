"use client";

import { CityApiSyncPluginTab } from "./CityApiSyncDemo";
import { motion } from "motion/react";
import type { MouseEvent } from "react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useMediaQuery } from "@/hooks/use-media-query";
import {
  AlertTriangle,
  Plug,
  Puzzle,
  Search,
  Settings2,
  Store,
  Wrench,
} from "lucide-react";
import OrganizationHeader from "@/components/organization/OrganizationHeader";
import OrganizationTabs from "@/components/organization/OrganizationTabs";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { FieldLabel, FieldTitle } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { OrganizationTabBehavior } from "@/types";

import {
  mockOrganization,
  mockMembers,
  mockProjects,
  demoMemberHours,
  demoMemberDetails,
  demoReportSummary,
} from "./organization-demo-data";
import { OrganizationDashboardDemo } from "./OrganizationDashboardDemo";

const demoPluginTabs: OrganizationTabBehavior[] = [
  {
    value: "san-ramon-api",
    label: "City API Sync",
    icon: <Plug className="h-4 w-4" />,
    content: <CityApiSyncPluginTab />,
  },
];

type DemoMarketplaceFilter = "all" | "installed" | "available" | "updates";

const demoMarketplacePlugins = [
  {
    key: "city-api-sync",
    name: "City API Sync",
    navLabel: "City API Sync",
    ownerName: "Lets Assist",
    ownerType: "Platform official",
    description:
      "Sync city permit APIs, Drive folders, Sheets rosters, Calendar events, and AI intake review queues.",
    installed: true,
    enabled: true,
    latestVersion: "1.8.2",
    installedVersion: "1.8.2",
    updatedAt: "2 minutes ago",
    visibility: "private",
    requiredScopes: ["projects:write", "reports:write", "plugin_data:read"],
    isForced: true,
    updateAvailable: false,
  },
  {
    key: "google-workspace-sync",
    name: "Google Workspace Sync",
    navLabel: "Integrations",
    ownerName: "Lets Assist",
    ownerType: "Platform official",
    description:
      "Push approved projects, volunteer slots, attendance ledgers, and certificates to Google Sheets, Calendar, and Drive.",
    installed: true,
    enabled: true,
    latestVersion: "2.4.0",
    installedVersion: "2.3.1",
    updatedAt: "3 days ago",
    visibility: "global",
    requiredScopes: ["calendar:write", "sheets:write", "drive:write"],
    isForced: false,
    updateAvailable: true,
  },
  {
    key: "ai-intake-review",
    name: "AI Intake Review",
    navLabel: "Review",
    ownerName: "Lets Assist Labs",
    ownerType: "Platform official",
    description:
      "Classifies imported forms, detects duplicate service requests, and drafts volunteer shifts for admin approval.",
    installed: false,
    enabled: false,
    latestVersion: "0.9.4",
    installedVersion: null,
    updatedAt: "1 week ago",
    visibility: "private",
    requiredScopes: ["ai:plugin", "projects:draft", "plugin_data:write"],
    isForced: false,
    updateAvailable: false,
  },
  {
    key: "certificate-batch-export",
    name: "Certificate Batch Export",
    navLabel: "Certificates",
    ownerName: "Lets Assist",
    ownerType: "Platform official",
    description:
      "Batch-generate verified service certificates and export signed PDFs for district or nonprofit records.",
    installed: false,
    enabled: false,
    latestVersion: "1.2.6",
    installedVersion: null,
    updatedAt: "5 days ago",
    visibility: "global",
    requiredScopes: ["certificates:write", "reports:read"],
    isForced: false,
    updateAvailable: false,
  },
];

function DemoPluginCard({
  plugin,
  mode,
}: {
  plugin: (typeof demoMarketplacePlugins)[number];
  mode: "installed" | "available";
}) {
  const isPrivate = plugin.visibility === "private";

  return (
    <div className="rounded-lg border border-border/70 bg-background px-3 py-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold">{plugin.name}</p>
            <Badge variant="outline">{plugin.navLabel}</Badge>
            {mode === "installed" ? (
              <Badge variant={plugin.enabled ? "default" : "secondary"}>
                {plugin.enabled ? "Enabled" : "Disabled"}
              </Badge>
            ) : (
              <Badge variant="secondary">Available</Badge>
            )}
            {isPrivate ? <Badge variant="destructive">Private</Badge> : null}
            {plugin.isForced ? (
              <Badge
                variant="default"
                className="bg-amber-600 hover:bg-amber-600"
              >
                Forced
              </Badge>
            ) : null}
            {plugin.updateAvailable ? (
              <Badge variant="outline">Update</Badge>
            ) : null}
          </div>
          <p className="line-clamp-2 text-xs text-muted-foreground">
            {plugin.description}
          </p>
          <p className="text-xs text-muted-foreground">
            {plugin.ownerName} · {plugin.ownerType} ·{" "}
            {mode === "installed"
              ? `Installed ${plugin.installedVersion} · Updated ${plugin.updatedAt}`
              : `v${plugin.latestVersion} · ${plugin.requiredScopes.length} permissions`}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-start gap-2 sm:justify-end">
          {mode === "installed" ? (
            <>
              <Button size="sm" variant="outline" disabled={isPrivate}>
                <Settings2 data-icon="inline-start" />
                Settings
              </Button>
              {plugin.updateAvailable ? (
                <Button size="sm" variant="secondary">
                  <Wrench data-icon="inline-start" />
                  Update
                </Button>
              ) : null}
              <Button size="sm" variant="outline" disabled={plugin.isForced}>
                {plugin.enabled ? "Disable" : "Enable"}
              </Button>
            </>
          ) : (
            <Button size="sm">
              <Store data-icon="inline-start" />
              Install
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function DemoPluginMarketplace() {
  const [marketplaceSearch, setMarketplaceSearch] = useState("");
  const [marketplaceFilter, setMarketplaceFilter] =
    useState<DemoMarketplaceFilter>("all");

  const filteredPlugins = useMemo(() => {
    const term = marketplaceSearch.trim().toLowerCase();
    return demoMarketplacePlugins.filter((plugin) => {
      const matchesFilter =
        marketplaceFilter === "all" ||
        (marketplaceFilter === "installed" && plugin.installed) ||
        (marketplaceFilter === "available" && !plugin.installed) ||
        (marketplaceFilter === "updates" && plugin.updateAvailable);

      if (!matchesFilter) return false;
      if (!term) return true;

      return [
        plugin.name,
        plugin.key,
        plugin.navLabel,
        plugin.ownerName,
        plugin.description,
      ]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [marketplaceFilter, marketplaceSearch]);

  const availablePlugins = filteredPlugins.filter(
    (plugin) => !plugin.installed,
  );
  const installedPlugins = filteredPlugins.filter((plugin) => plugin.installed);
  const installedCount = demoMarketplacePlugins.filter(
    (plugin) => plugin.installed,
  ).length;
  const enabledCount = demoMarketplacePlugins.filter(
    (plugin) => plugin.enabled,
  ).length;
  const updateCount = demoMarketplacePlugins.filter(
    (plugin) => plugin.updateAvailable,
  ).length;

  const marketplaceSections = (
    <>
      {marketplaceFilter === "all" || marketplaceFilter === "available" ? (
        <section className="flex flex-col gap-3 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold">Available to install</p>
              <p className="text-xs text-muted-foreground">
                New plugins your organization can activate.
              </p>
            </div>
            <Badge variant="secondary">{availablePlugins.length}</Badge>
          </div>
          {availablePlugins.length === 0 ? (
            <Empty className="rounded-xl border bg-muted/20 py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Store />
                </EmptyMedia>
                <EmptyTitle>No available plugins in this view</EmptyTitle>
                <EmptyDescription>
                  Try switching filters or clearing the search query.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="grid gap-3">
              {availablePlugins.map((plugin) => (
                <DemoPluginCard
                  key={plugin.key}
                  plugin={plugin}
                  mode="available"
                />
              ))}
            </div>
          )}
        </section>
      ) : null}

      {marketplaceFilter === "all" ||
      marketplaceFilter === "installed" ||
      marketplaceFilter === "updates" ? (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold">Installed plugins</p>
              <p className="text-xs text-muted-foreground">
                Manage active plugins and update settings.
              </p>
            </div>
            <Badge variant="secondary">{installedPlugins.length}</Badge>
          </div>
          {installedPlugins.length === 0 ? (
            <Empty className="rounded-xl border bg-muted/20 py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Puzzle />
                </EmptyMedia>
                <EmptyTitle>No installed plugins in this view</EmptyTitle>
                <EmptyDescription>
                  Install a plugin to configure and manage it here.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="grid gap-3">
              {installedPlugins.map((plugin) => (
                <DemoPluginCard
                  key={plugin.key}
                  plugin={plugin}
                  mode="installed"
                />
              ))}
            </div>
          )}
        </section>
      ) : null}

      {filteredPlugins.length === 0 ? (
        <Empty className="py-8">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>No matching plugins</EmptyTitle>
            <EmptyDescription>
              Try a different search term or filter.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
    </>
  );

  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button
            variant="outline"
            className="w-full sm:w-auto cursor-pointer hover:bg-muted"
          >
            <Store data-icon="inline-start" />
            Open plugin marketplace
          </Button>
        }
      />
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <Store className="size-5" />
            Plugin marketplace
          </DialogTitle>
          <DialogDescription>
            Search and manage plugins for San Ramon City Alliance.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 rounded-xl border bg-muted/25 p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium">Organization plugins</p>
              <p className="text-sm text-muted-foreground">
                Install, update, and configure plugins scoped to this
                organization.
              </p>
              <div className="flex flex-wrap gap-2">
                <Badge variant="secondary">
                  {demoMarketplacePlugins.length} available
                </Badge>
                <Badge variant="secondary">{installedCount} installed</Badge>
                <Badge variant="secondary">{enabledCount} enabled</Badge>
                <Badge variant="secondary">{updateCount} update pending</Badge>
              </div>
            </div>
            <div className="rounded-lg border bg-background px-3 py-2 text-xs text-muted-foreground">
              Runtime: private plugin catalog
            </div>
          </div>

          <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
            <div className="w-full lg:flex-1">
              <FieldLabel htmlFor="demo-organization-plugin-search">
                Search plugins
              </FieldLabel>
              <InputGroup className="mt-2">
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
                <InputGroupInput
                  id="demo-organization-plugin-search"
                  placeholder="Search by name, key, owner, or description"
                  value={marketplaceSearch}
                  onChange={(event) => setMarketplaceSearch(event.target.value)}
                />
              </InputGroup>
            </div>

            <div className="flex flex-col gap-2 lg:min-w-80">
              <FieldTitle>Filter</FieldTitle>
              <ToggleGroup
                value={[marketplaceFilter]}
                onValueChange={(value) => {
                  const nextValue = value[0];
                  if (
                    nextValue === "all" ||
                    nextValue === "installed" ||
                    nextValue === "available" ||
                    nextValue === "updates"
                  ) {
                    setMarketplaceFilter(nextValue);
                  }
                }}
                spacing={2}
              >
                <ToggleGroupItem value="all">All</ToggleGroupItem>
                <ToggleGroupItem value="installed">Installed</ToggleGroupItem>
                <ToggleGroupItem value="available">Available</ToggleGroupItem>
                <ToggleGroupItem value="updates">Needs update</ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>

          <ScrollArea className="max-h-120 rounded-2xl border">
            <div className="flex flex-col gap-6 p-4">{marketplaceSections}</div>
          </ScrollArea>

          <div className="rounded-xl border bg-card p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 rounded-md border bg-muted p-1.5">
                <AlertTriangle className="size-4 text-muted-foreground" />
              </span>
              <div className="flex flex-col gap-1">
                <p className="text-sm font-semibold">
                  Private plugin installs are scoped
                </p>
                <p className="text-sm text-muted-foreground">
                  Plugin settings, data tables, AI usage, and sync jobs stay
                  attached to this organization and its installed plugin
                  version.
                </p>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// The mock uses the phone section switcher, so the tab strip is never cut off.
const DEMO_NAVIGATION = { compactHeader: true, defaultTab: "reports" };

// Only the mock lives here. OrgToolingIntro renders the section, heading,
// features and links around it.
export default function OrgToolingSection() {
  // Below `sm` the mock drops Invite so the header actions stay on one line.
  const isWide = useMediaQuery("(min-width: 640px)");
  const handleMockOrganizationClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const projectLink = target.closest('a[href^="/projects"]');

    if (!projectLink) {
      return;
    }

    event.preventDefault();
    toast.info("This is just a mockup.", {
      description: "Real organizations open the live project from here.",
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ duration: 0.5 }}
      className="relative mx-auto mt-12 w-full max-w-6xl"
    >
      <div className="relative rounded-2xl border bg-card shadow-(--card-shadow)">
        <div
          className="p-4 sm:p-6"
          onClickCapture={handleMockOrganizationClick}
        >
          <OrganizationHeader
            organization={mockOrganization}
            userRole="admin"
            memberCount={mockMembers.length}
            showInviteAction={isWide}
            headingLevel={2}
          />
          <div className="mt-6">
            <OrganizationTabs
              organization={mockOrganization}
              members={mockMembers}
              projects={mockProjects}
              userRole="admin"
              currentUserId="u1"
              reportSummary={demoReportSummary}
              organizationCreatedLabel="January 1, 2025"
              demoReportsContent={
                <OrganizationDashboardDemo summary={demoReportSummary} />
              }
              demoAdminToolsContent={<DemoPluginMarketplace />}
              pluginTabs={demoPluginTabs}
              pluginNavigationOverrides={DEMO_NAVIGATION}
              demoMemberHours={demoMemberHours}
              demoMemberDetails={demoMemberDetails}
            />
          </div>
        </div>
      </div>
    </motion.div>
  );
}
