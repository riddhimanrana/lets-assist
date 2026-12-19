"use client";
import { safeConsole } from "@/lib/safe-console";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import ProjectsTab from "@/app/organization/[id]/ProjectsTab";
import { useEffect } from "react";
import { useHydrated } from "@/hooks/useHydrated";
import { useOrganizationPreview } from "./organization-preview";
import type { ReactNode } from "react";
import {
  LayoutDashboard,
  Users,
  Folders,
  ShieldCheck,
  BarChart3,
  Check,
} from "lucide-react";
import Link from "next/link";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import {
  buildNavigationDestinationGroups,
  findActiveNavigationDestination,
  isNavigationValueActive,
  type OrganizationNavigationDestination,
} from "./organization-navigation-destinations";
import type {
  Organization,
  OrganizationTabBehavior,
  ResolvedOrganizationPluginSurface,
  OrganizationNavigationBehavior,
} from "@/types";
import { OrganizationOverviewTab } from "./OrganizationOverviewTab";
import { OrganizationTabsNavigation } from "./OrganizationTabsNavigation";
import type { OrganizationProject } from "@/lib/organization/project-list";
import {
  resolveActiveOrganizationTab,
  resolveOrganizationTabAlias,
} from "@/lib/plugins/active-organization-plugin-tabs";

type OrganizationMember = {
  id: string;
  user_id: string;
  role: "admin" | "staff" | "member";
  joined_at: string;
  profiles?:
    | {
        id?: string;
        username?: string | null;
        full_name?: string | null;
        avatar_url?: string | null;
      }
    | Array<{
        id?: string;
        username?: string | null;
        full_name?: string | null;
        avatar_url?: string | null;
      }>
    | null;
};

const MembersTab = dynamic(() => import("@/app/organization/[id]/MembersTab"), {
  loading: () => (
    <p role="status" className="text-muted-foreground py-6 text-sm">
      Loading members…
    </p>
  ),
});
const ReportsTab = dynamic(() => import("@/app/organization/[id]/ReportsTab"));

function navigateWithFullDocument(href: string) {
  // This opt-in releases retained plugin route trees after heavy review pages.
  window.location.assign(href);
}

type OrganizationWithWebsite = Organization & {
  website?: string | null;
  created_at?: string | null;
};

export type OrganizationPluginRouteTabLink = {
  value: string;
  label: string;
  href: string;
  minimumRole?: "public" | "member" | "staff" | "admin";
};

interface OrganizationTabsProps {
  organization: OrganizationWithWebsite;
  members: OrganizationMember[];
  projects: OrganizationProject[];
  memberCount?: number | null;
  loadError?: string;
  organizerTools?: boolean;
  showProjectSummary?: boolean;
  userRole: string | null;
  currentUserId: string | undefined;
  reportSummary?: {
    scope?: "public" | "organization";
    totalHours: number;
  } | null;
  organizationSlug?: string;
  organizationCreatedLabel: string;
  canViewMembers?: boolean;
  pluginOverviewExtensions?: ResolvedOrganizationPluginSurface[];
  pluginTabs?: OrganizationTabBehavior[];
  pluginRouteTabs?: OrganizationPluginRouteTabLink[];
  pluginNavigationOverrides?: OrganizationNavigationBehavior;
  sheetsWorkerEnabled?: boolean;
  demoReportsContent?: ReactNode;
  demoAdminToolsContent?: ReactNode;
  demoMemberHours?: Record<
    string,
    { totalHours: number; eventCount: number; lastEventDate?: string }
  >;
  demoMemberDetails?: Record<
    string,
    {
      events: Array<{
        id: string;
        projectTitle: string;
        eventDate: string;
        hours: number;
        isCertified: boolean;
        organizationName: string;
      }>;
      totalHours: number;
    }
  >;
}

export default function OrganizationTabs({
  organization,
  members,
  memberCount = members?.length,
  loadError,
  organizerTools = false,
  showProjectSummary = true,
  projects,
  userRole,
  currentUserId,
  reportSummary,
  organizationSlug,
  organizationCreatedLabel,
  canViewMembers = true,
  pluginOverviewExtensions = [],
  pluginTabs = [],
  pluginRouteTabs = [],
  pluginNavigationOverrides = {},
  sheetsWorkerEnabled = false,
  demoReportsContent,
  demoAdminToolsContent,
  demoMemberHours,
  demoMemberDetails,
}: OrganizationTabsProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const navigationHydrated = useHydrated();
  const preview = useOrganizationPreview();
  const localTab = preview?.tab;
  const rolePriority = { public: 0, member: 1, staff: 2, admin: 3 } as const;
  const viewerPriority =
    userRole === "admin" || userRole === "staff" || userRole === "member"
      ? rolePriority[userRole]
      : 0;
  const hasRouteAccess = (
    minimumRole: OrganizationPluginRouteTabLink["minimumRole"] = "member",
  ) => viewerPriority >= rolePriority[minimumRole];
  const organizationPath =
    organizationSlug ?? organization.username ?? organization.id;
  const buildPluginHref = (pluginKey: string, routePath?: string) =>
    `/organization/${organizationPath}/plugins/${pluginKey}${routePath ? `/${routePath}` : ""}`;
  const coreTabReplacements =
    pluginNavigationOverrides.coreTabReplacements ?? {};
  const visiblePluginRouteTabs = pluginRouteTabs.filter((tab) =>
    hasRouteAccess(tab.minimumRole),
  );
  const primaryPluginTabs = pluginTabs.filter(
    (tab) => !tab.navigationSection || tab.navigationSection === "primary",
  );
  const morePluginTabs = pluginTabs.filter(
    (tab) => tab.navigationSection === "more",
  );
  const routeBackedTabs = new Map<string, string>();
  for (const tab of visiblePluginRouteTabs) {
    routeBackedTabs.set(tab.value, tab.href);
  }
  for (const [tabKey, replacement] of Object.entries(coreTabReplacements)) {
    if (replacement && hasRouteAccess(replacement.minimumRole)) {
      routeBackedTabs.set(
        tabKey,
        buildPluginHref(replacement.pluginKey, replacement.routePath),
      );
    }
  }
  const getCoreLabel = (
    tabKey: "overview" | "members" | "projects" | "reports",
    fallback: string,
  ) => coreTabReplacements[tabKey]?.label ?? fallback;
  const isCoreReplaced = (
    tabKey: "overview" | "members" | "projects" | "reports",
  ) => Boolean(coreTabReplacements[tabKey] && routeBackedTabs.has(tabKey));
  const canViewReports =
    !pluginNavigationOverrides.hideReportsTab &&
    (userRole === "admin" ||
      userRole === "staff" ||
      Boolean(demoReportsContent));
  const showOverviewTab =
    !pluginNavigationOverrides.hideOverviewTab &&
    (!coreTabReplacements.overview || routeBackedTabs.has("overview"));
  const showMembersTab =
    canViewMembers &&
    !pluginNavigationOverrides.hideMembersTab &&
    (!coreTabReplacements.members || routeBackedTabs.has("members"));
  const showProjectsTab =
    !pluginNavigationOverrides.hideProjectsTab &&
    (!coreTabReplacements.projects || routeBackedTabs.has("projects"));
  const showReportsTab =
    canViewReports &&
    (!coreTabReplacements.reports || routeBackedTabs.has("reports"));

  const activeTab = resolveActiveOrganizationTab({
    requestedTab: localTab ?? searchParams.get("tab") ?? undefined,
    defaultTab: pluginNavigationOverrides.defaultTab,
    aliases: pluginNavigationOverrides.tabAliases,
    availableTabs: [
      ...(showOverviewTab ? ["overview"] : []),
      ...(showMembersTab ? ["members"] : []),
      ...(showProjectsTab ? ["projects"] : []),
      ...(showReportsTab ? ["reports"] : []),
      ...pluginTabs.map((t) => t.value),
      ...visiblePluginRouteTabs.map((t) => t.value),
    ],
  });
  const activePluginParentValue = pluginTabs.find(
    (tab) => tab.value === activeTab,
  )?.parentValue;
  /**
   * The utility menu reads as selected both for a directly active entry and for
   * the entry that owns the active child tab.
   */
  const activeMoreTab = morePluginTabs.find((tab) =>
    isNavigationValueActive(tab.value, activeTab, activePluginParentValue),
  );
  // Every organization uses the same page navigation: line tabs from tablet
  // width up and one section switcher on phones (OrganizationTabsNavigation).
  const sectionGroupLabel =
    pluginNavigationOverrides.sectionMenuLabel ?? "Workspace";
  const utilityGroupLabel =
    pluginNavigationOverrides.utilityMenuGroupLabel ?? "Administration";
  const workspaceCandidateDestinations: OrganizationNavigationDestination[] = [
    ...(showOverviewTab
      ? [
          {
            value: "overview",
            label: getCoreLabel("overview", "Overview"),
            icon: <LayoutDashboard className="h-4 w-4 shrink-0" />,
            href: routeBackedTabs.get("overview"),
          },
        ]
      : []),
    ...(showMembersTab
      ? [
          {
            value: "members",
            label: getCoreLabel(
              "members",
              pluginNavigationOverrides.membersTabLabel || "Members",
            ),
            icon: <Users className="h-4 w-4 shrink-0" />,
            href: routeBackedTabs.get("members"),
          },
        ]
      : []),
    ...(showProjectsTab
      ? [
          {
            value: "projects",
            label: getCoreLabel(
              "projects",
              pluginNavigationOverrides.projectsTabLabel || "Projects",
            ),
            icon: <Folders className="h-4 w-4 shrink-0" />,
            href: routeBackedTabs.get("projects"),
          },
        ]
      : []),
    ...(showReportsTab
      ? [
          {
            value: "reports",
            label: getCoreLabel("reports", "Dashboard"),
            icon: <BarChart3 className="h-4 w-4 shrink-0" />,
            href: routeBackedTabs.get("reports"),
          },
        ]
      : []),
    ...primaryPluginTabs.map((tab) => ({
      value: tab.value,
      label: tab.label,
      icon: tab.icon,
    })),
    ...visiblePluginRouteTabs.map((tab) => ({
      value: tab.value,
      label: tab.label,
      icon: <ShieldCheck className="h-4 w-4 shrink-0" />,
      href: tab.href,
    })),
  ];
  const utilityCandidateDestinations: OrganizationNavigationDestination[] =
    morePluginTabs.map((tab) => ({
      value: tab.value,
      label: tab.label,
      icon: tab.icon,
    }));
  /**
   * Overlapping inputs (a core replacement that is also a plugin route tab, a
   * primary tab repeated under the utility menu, …) must collapse to one entry
   * so the switcher never renders duplicate values or React keys.
   */
  const { workspaceDestinations, utilityDestinations, switcherDestinations } =
    buildNavigationDestinationGroups(
      workspaceCandidateDestinations,
      utilityCandidateDestinations,
    );
  const activeDestination = findActiveNavigationDestination(
    switcherDestinations,
    activeTab,
    activePluginParentValue,
  );
  const activeDestinationLabel = activeDestination?.label ?? sectionGroupLabel;

  useEffect(() => {
    if (localTab !== undefined) return;
    const requestedTab = searchParams.get("tab");
    if (requestedTab && requestedTab !== activeTab) {
      const params = new URLSearchParams(searchParams.toString());
      params.set("tab", activeTab);
      router.replace(`?${params.toString()}`, { scroll: false });
    }
  }, [activeTab, localTab, router, searchParams]);

  const handleTabChange = (value: string) => {
    const canonicalValue = resolveOrganizationTabAlias(
      value,
      pluginNavigationOverrides.tabAliases,
    );
    if (preview) return preview.selectTab(canonicalValue);
    const routeHref = routeBackedTabs.get(canonicalValue);
    if (routeHref) {
      if (pluginNavigationOverrides.fullDocumentTabNavigation) {
        navigateWithFullDocument(routeHref);
        return;
      }
      router.push(routeHref);
      return;
    }

    const params = new URLSearchParams(searchParams.toString());
    for (const key of pluginNavigationOverrides.transientQueryParams ?? []) {
      params.delete(key);
    }
    params.set("tab", canonicalValue);
    const nextHref = `?${params.toString()}`;
    if (pluginNavigationOverrides.fullDocumentTabNavigation) {
      navigateWithFullDocument(nextHref);
      return;
    }
    router.replace(nextHref, { scroll: false });
  };

  const getTabHref = (value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const key of pluginNavigationOverrides.transientQueryParams ?? []) {
      params.delete(key);
    }
    params.set(
      "tab",
      resolveOrganizationTabAlias(value, pluginNavigationOverrides.tabAliases),
    );
    return `?${params.toString()}`;
  };

  const renderSectionSwitcherItem = (
    destination: OrganizationNavigationDestination,
  ) => {
    const isActive = destination.value === activeDestination?.value;

    return (
      <DropdownMenuItem
        key={`section-${destination.value}`}
        onClick={preview ? () => handleTabChange(destination.value) : undefined}
        render={
          preview ? undefined : pluginNavigationOverrides.fullDocumentTabNavigation ? (
            <a href={destination.href ?? getTabHref(destination.value)} />
          ) : (
            <Link href={destination.href ?? getTabHref(destination.value)} />
          )
        }
        aria-current={isActive ? "page" : undefined}
        // The section switcher only opens on phones: 44px touch targets.
        className="min-h-11 justify-between"
      >
        <span className="flex min-w-0 items-center gap-2">
          {destination.icon}
          <span className="truncate">{destination.label}</span>
        </span>
        {isActive ? <Check aria-hidden="true" /> : null}
      </DropdownMenuItem>
    );
  };

  useEffect(() => {
    if (activeTab !== "reports" || localTab !== undefined) return;
    const root = document.documentElement;
    const original = root.style.scrollbarGutter;
    const updateGutter = () => {
      root.style.scrollbarGutter =
        root.scrollHeight - root.clientHeight > 1 ? "stable" : original;
    };
    const frame = window.requestAnimationFrame(updateGutter);
    window.addEventListener("resize", updateGutter);
    return () => {
      window.cancelAnimationFrame(frame);
      root.style.scrollbarGutter = original;
      window.removeEventListener("resize", updateGutter);
    };
  }, [activeTab, localTab]);

  // Validate input data
  if (!Array.isArray(members)) {
    safeConsole.error("OrganizationTabs: members prop is not an array");
    return (
      <Alert variant="destructive">
        <AlertDescription>Member data could not be loaded.</AlertDescription>
      </Alert>
    );
  }

  if (!Array.isArray(projects)) {
    safeConsole.error("OrganizationTabs: projects prop is not an array");
    return (
      <Alert variant="destructive">
        <AlertDescription>Project data could not be loaded.</AlertDescription>
      </Alert>
    );
  }

  return (
    <Tabs
      data-organization-tabs-hydrated={navigationHydrated}
      defaultValue="overview"
      value={activeTab}
      onValueChange={handleTabChange}
      className="w-full"
    >
      <OrganizationTabsNavigation
        switcherDestinations={switcherDestinations}
        workspaceDestinations={workspaceDestinations}
        utilityDestinations={utilityDestinations}
        activeDestination={activeDestination}
        activeDestinationLabel={activeDestinationLabel}
        sectionGroupLabel={sectionGroupLabel}
        utilityGroupLabel={utilityGroupLabel}
        renderSectionSwitcherItem={renderSectionSwitcherItem}
        pluginNavigationOverrides={pluginNavigationOverrides}
        activePluginParentValue={activePluginParentValue}
        morePluginTabs={morePluginTabs}
        activeMoreTab={activeMoreTab}
        activeTab={activeTab}
        getTabHref={getTabHref}
        fullDocumentTabNavigation={Boolean(
          pluginNavigationOverrides.fullDocumentTabNavigation,
        )}
      />

      {loadError && (
        <TabsContent value={activeTab}>
          <Alert variant="destructive">
            <AlertDescription>
              {loadError}{" "}
              <button
                type="button"
                className="font-medium underline"
                onClick={() => router.refresh()}
              >
                Try again
              </button>
            </AlertDescription>
          </Alert>
        </TabsContent>
      )}
      {!loadError &&
        !pluginNavigationOverrides.hideOverviewTab &&
        !isCoreReplaced("overview") && (
          <OrganizationOverviewTab
            emailPreferencesHref={
              demoReportsContent
                ? undefined
                : `/organization/${encodeURIComponent(organizationPath)}/email-preferences`
            }
            organization={organization}
            organizationCreatedLabel={organizationCreatedLabel}
            currentUserId={demoReportsContent ? undefined : currentUserId}
            organizerTools={organizerTools}
            showProjectSummary={showProjectSummary}
            projects={projects}
            memberCount={memberCount}
            totalHours={reportSummary?.totalHours ?? null}
            hoursScope={reportSummary?.scope}
            pluginOverviewExtensions={pluginOverviewExtensions}
            userRole={userRole}
            projectsHref={
              showProjectsTab
                ? (routeBackedTabs.get("projects") ?? getTabHref("projects"))
                : undefined
            }
            demoAdminToolsContent={demoAdminToolsContent}
          />
        )}

      {!loadError &&
        canViewMembers &&
        !pluginNavigationOverrides.hideMembersTab &&
        !isCoreReplaced("members") && (
          <TabsContent value="members">
            <MembersTab
              members={members}
              userRole={userRole}
              organizationId={organization.id}
              currentUserId={currentUserId}
              canViewMembers={canViewMembers}
              membersHiddenFromPublic={
                organization.show_members_publicly === false
              }
              demoMemberHours={demoMemberHours}
              demoMemberDetails={demoMemberDetails}
            />
          </TabsContent>
        )}

      {!loadError &&
        !pluginNavigationOverrides.hideProjectsTab &&
        !isCoreReplaced("projects") && (
          <TabsContent
            value="projects"
            ref={preview?.projectsPanel}
            aria-label="Projects"
            className="rounded-lg focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ProjectsTab
              currentUserId={demoReportsContent ? undefined : currentUserId}
              demo={Boolean(demoReportsContent)}
              projects={projects}
              organizationId={organization.id}
              userRole={userRole}
              showCreateAction={
                pluginNavigationOverrides.hideProjectAction === true
              }
            />
          </TabsContent>
        )}

      {canViewReports && !isCoreReplaced("reports") && (
        <TabsContent value="reports">
          {demoReportsContent ?? (
            <ReportsTab
              sheetsWorkerEnabled={sheetsWorkerEnabled}
              organizationId={organization.id}
              organizationName={organization.name}
              userRole={userRole}
              organizationSlug={organizationSlug}
            />
          )}
        </TabsContent>
      )}

      {pluginTabs.map((pt) => (
        <TabsContent key={pt.value} value={pt.value}>
          {pt.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
