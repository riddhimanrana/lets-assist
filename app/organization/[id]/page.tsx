import { withOrganizationOpenings } from "./server/organization-openings";
import { readOrganizationProjects } from "./server/organization-project-read";
import { safeConsole } from "@/lib/safe-console";
import { getPublicOrganizationForRender } from "./server/public-organization-read";
import { loadVisibleOrganizationReport } from "./server/overview-report-read";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { formatUtcCalendarDateLabel } from "@/lib/date-format";
import {
  readActiveMemberCount,
  readOrganizationMembers,
} from "./server/organization-member-read";
import { Metadata } from "next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import OrganizationHeader from "@/components/organization/OrganizationHeader";
import OrganizationSetupChecklist from "@/components/organization/OrganizationSetupChecklist";
import { deriveOrganizationSetupChecklist } from "@/lib/organization/setup-checklist";
import { readOrganizationSetupState } from "./server/setup-checklist-query";
import OrganizationTabs from "@/components/organization/OrganizationTabs";
import type { OrganizationPluginRouteTabLink } from "@/components/organization/OrganizationTabs";
import { getRegisteredPlugin } from "@/lib/plugins/registry";
import { loadOrganizationPluginNavigation } from "./server/plugin-navigation-read";
import { resolveOrganizationPluginSurfaces } from "@/lib/plugins/resolve-plugin-surfaces";
import {
  hasOrganizationPluginAccess,
  resolveOrganizationPluginExperiences,
} from "@/lib/plugins/resolve-org-plugins";
import { getOrganizationReportData } from "./reports/actions";
import { getPublicOrganizationReportSummary } from "@/lib/organization/report-service";
import { getOrganizationCoreDataScope } from "@/lib/organization/organization-core-data-scope";
import { organizationCanonicalUrl } from "@/lib/organization/canonical-url";
import type { Organization, OrganizationNavigationBehavior } from "@/types";
import {
  createRemoteReadonlyClient,
  getRemoteUserIdForLocalUser,
} from "@/lib/supabase/preview-source";
import { getServerPreviewSource } from "@/lib/supabase/preview-source.server";
import { cn } from "@/lib/utils";
import { shouldRedirectMemberToPluginRoot } from "@/lib/plugins/organization-page-routing";
import { toOrganizationPluginAccessRole } from "@/lib/plugins/access-role";
import {
  projectActiveOrganizationPluginTabs,
  resolveActiveOrganizationTab,
} from "@/lib/plugins/active-organization-plugin-tabs";

type Props = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

type OrganizationMemberRecord = {
  user_id: string;
  role: string;
  status: string | null;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const previewSource = await getServerPreviewSource();
  const org = await getPublicOrganizationForRender(id, previewSource);
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://lets-assist.com";

  if (!org) {
    return {
      title: "Organization Not Found",
      description: "The requested organization could not be found.",
    };
  }

  const orgUrl = `${baseUrl}/organization/${org.username || org.id}`;
  const description =
    org.description ||
    `${org.name} organization page - View volunteer opportunities and projects`;
  const ogImageUrl = `${baseUrl}/organization/${org.username || org.id}/opengraph-image`;

  return {
    title: org.name,
    description,
    metadataBase: new URL(baseUrl),
    openGraph: {
      title: org.name,
      description,
      url: orgUrl,
      siteName: "Let's Assist",
      type: "profile",
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: `${org.name} on Let's Assist`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: org.name,
      description,
      images: [ogImageUrl],
    },
    alternates: {
      canonical: orgUrl,
    },
  };
}

export default async function OrganizationPage({
  params,
  searchParams,
}: Props): Promise<React.ReactElement> {
  const { id } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const supabase = await createClient();
  const previewSource = await getServerPreviewSource();
  const readClient =
    previewSource === "remote"
      ? (createRemoteReadonlyClient() ?? supabase)
      : supabase;
  const [{ user }, organization] = await Promise.all([
    getAuthUser(),
    getPublicOrganizationForRender(id, previewSource),
  ]);
  const isUUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

  if (!organization) {
    notFound();
  }

  // If accessed by ID but has username, redirect to the username URL for better SEO
  if (isUUID && organization.username) {
    redirect(
      organizationCanonicalUrl(organization.username, resolvedSearchParams),
    );
  }

  // Determine the user's role in this organization
  const effectiveUserId =
    user && previewSource === "remote"
      ? getRemoteUserIdForLocalUser(user.email) || user.id
      : user?.id;
  const pluginViewerUserId =
    previewSource === "remote" ? undefined : effectiveUserId;

  const [membershipResult, [pluginExperience]] = await Promise.all([
    user && effectiveUserId
      ? readClient
          .from("organization_members")
          .select("user_id, role, status")
          .eq("organization_id", organization.id)
          .eq("user_id", effectiveUserId)
          .eq("status", "active")
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    resolveOrganizationPluginExperiences([organization.id]),
  ]);
  if (membershipResult.error)
    throw new Error("Could not check organization membership.");
  const memberRecord = membershipResult.data as OrganizationMemberRecord | null;
  const userRole = memberRecord?.role || null;

  const organizationExperience = pluginExperience?.experience ?? null;
  const pluginRole = toOrganizationPluginAccessRole(userRole);
  const {
    tabs: pluginTabsContributions,
    overrides: navOverridesContributions,
    plugins: allResolvedPlugins,
  } = await loadOrganizationPluginNavigation({
    organizationId: organization.id,
    organizationSlug: organization.username ?? organization.id,
    organizationName: organization.name,
    viewerRole: pluginRole,
    viewerUserId: pluginViewerUserId,
    userId: user?.id ?? null,
    userEmail: user?.email ?? null,
    searchParams: resolvedSearchParams,
  });
  const hasEmbeddedOrganizationTabs = pluginTabsContributions.some(
    (contribution) => contribution.pluginKey === pluginExperience?.pluginKey,
  );

  if (!userRole && organizationExperience?.publicPage === "private") {
    notFound();
  }

  if (!userRole && organizationExperience?.publicPage === "plugin") {
    const organizationSlug = organization.username ?? organization.id;
    const routeSuffix = organizationExperience.publicRoute
      ? `/${organizationExperience.publicRoute}`
      : "";
    redirect(
      `/organization/${organizationSlug}/plugins/${pluginExperience.pluginKey}${routeSuffix}`,
    );
  }

  if (
    shouldRedirectMemberToPluginRoot({
      userRole,
      publicPage: organizationExperience?.publicPage ?? null,
      hasEmbeddedOrganizationTabs,
    })
  ) {
    const organizationSlug = organization.username ?? organization.id;
    redirect(
      `/organization/${organizationSlug}/plugins/${pluginExperience.pluginKey}`,
    );
  }

  const navOverrides =
    navOverridesContributions.reduce<OrganizationNavigationBehavior>(
      (acc, contribution) => ({
        ...acc,
        ...contribution.behavior,
        coreTabReplacements: {
          ...(acc.coreTabReplacements ?? {}),
          ...(contribution.behavior.coreTabReplacements ?? {}),
        },
      }),
      {},
    );

  // Check if members should be visible
  // Members are visible if: show_members_publicly is true OR user is a member
  const canViewMembers =
    organizationExperience?.members !== "hidden" &&
    (organization.show_members_publicly !== false || !!userRole);
  const allowedPluginSurfaces = navOverrides.pluginSurfaceAllowlist;
  const isAllowedPluginSurface = (pluginKey: string) =>
    !allowedPluginSurfaces?.length || allowedPluginSurfaces.includes(pluginKey);
  const pluginTabs = pluginTabsContributions
    .filter((contribution) => isAllowedPluginSurface(contribution.pluginKey))
    .flatMap((c) => c.behavior);
  const organizationForDisplay = {
    id: organization.id,
    name: organization.name,
    username: organization.username ?? organization.id,
    description: organization.description ?? undefined,
    website: organization.website,
    logo_url: organization.logo_url ?? undefined,
    type: organization.type,
    verified: organization.verified ?? false,
    show_members_publicly: organization.show_members_publicly,
    created_at: organization.created_at,
  } satisfies Organization & {
    website?: string | null;
    created_at?: string | null;
  };

  const resolvedPlugins = allResolvedPlugins.filter((plugin) =>
    isAllowedPluginSurface(plugin.key),
  );
  const pluginRouteTabs: OrganizationPluginRouteTabLink[] =
    resolvedPlugins.flatMap((plugin) => {
      const definition = getRegisteredPlugin(plugin.key);
      if (!definition?.manifest.routes?.length) return [];

      return definition.manifest.routes
        .filter((route) => route.navSection === "organization")
        .filter((route) => {
          const minimumRole =
            route.minimumRole ?? plugin.minimumRole ?? "member";
          if (minimumRole === "public") return true;
          return hasOrganizationPluginAccess(pluginRole, minimumRole);
        })
        .map((route) => ({
          value: `${plugin.key}:${route.path}`,
          label: route.label,
          href: `/organization/${organizationForDisplay.username}/plugins/${plugin.key}${
            route.path === "overview" ? "" : `/${route.path}`
          }`,
          minimumRole: route.minimumRole ?? plugin.minimumRole ?? "member",
        }));
    });

  const overviewReplacement = navOverrides.coreTabReplacements?.overview;
  const canUseOverviewReplacement =
    overviewReplacement &&
    (overviewReplacement.minimumRole === "public" ||
      hasOrganizationPluginAccess(
        pluginRole,
        overviewReplacement.minimumRole ?? "member",
      ));

  const canUseCoreReplacement = (
    tab: "overview" | "members" | "projects" | "reports",
  ) => {
    const replacement = navOverrides.coreTabReplacements?.[tab];
    return (
      !replacement ||
      replacement.minimumRole === "public" ||
      hasOrganizationPluginAccess(
        pluginRole,
        replacement.minimumRole ?? "member",
      )
    );
  };
  const availableEmbeddedTabs = [
    ...(!navOverrides.hideOverviewTab && canUseCoreReplacement("overview")
      ? ["overview"]
      : []),
    ...(canViewMembers &&
    !navOverrides.hideMembersTab &&
    canUseCoreReplacement("members")
      ? ["members"]
      : []),
    ...(!navOverrides.hideProjectsTab && canUseCoreReplacement("projects")
      ? ["projects"]
      : []),
    ...(!navOverrides.hideReportsTab &&
    (userRole === "admin" || userRole === "staff") &&
    canUseCoreReplacement("reports")
      ? ["reports"]
      : []),
    ...pluginTabs.map((tab) => tab.value),
    ...pluginRouteTabs.map((tab) => tab.value),
  ];
  const activeEmbeddedTab = resolveActiveOrganizationTab({
    requestedTab: resolvedSearchParams.tab,
    defaultTab: navOverrides.defaultTab,
    aliases: navOverrides.tabAliases,
    availableTabs: availableEmbeddedTabs,
  });
  const activePluginTabs = projectActiveOrganizationPluginTabs(
    pluginTabs,
    activeEmbeddedTab,
  );

  if (
    !resolvedSearchParams.tab &&
    overviewReplacement &&
    canUseOverviewReplacement
  ) {
    redirect(
      `/organization/${organizationForDisplay.username}/plugins/${overviewReplacement.pluginKey}${
        overviewReplacement.routePath ? `/${overviewReplacement.routePath}` : ""
      }`,
    );
  }

  const coreDataScope = getOrganizationCoreDataScope({
    activeTab: activeEmbeddedTab,
    canViewMembers,
    navigation: navOverrides,
    projectsHidden: organizationExperience?.projects === "hidden",
  });
  const organizationCreatedLabel = formatUtcCalendarDateLabel(
    organization.created_at,
  );
  const [
    memberCount,
    formattedMembers,
    projectResult,
    reportSummary,
    pluginOverviewExtensions,
    setupState,
  ] = await Promise.all([
    !coreDataScope.memberCount
      ? null
      : userRole
        ? readActiveMemberCount(readClient, organization.id)
        : organization.public_member_count,
    coreDataScope.memberRows
      ? readOrganizationMembers(
          readClient,
          organization.id,
          userRole,
          previewSource === "remote",
        ).catch(() => {
          safeConsole.error("Organization directory unavailable");
          return null;
        })
      : [],
    coreDataScope.projects
      ? readOrganizationProjects(
          readClient,
          organization.id,
          userRole,
          coreDataScope.overview,
        )
          .then(async ({ data }) => ({
            data: await withOrganizationOpenings(data, {
              organizationId: organization.id,
              viewerId: organizationExperience ? undefined : pluginViewerUserId,
              role: userRole,
              overview: coreDataScope.overview,
            }),
          }))
          .catch(() => {
            safeConsole.error("Organization projects unavailable");
            return null;
          })
      : { data: [] },
    loadVisibleOrganizationReport({
      hidden:
        !coreDataScope.overview ||
        !coreDataScope.projects ||
        previewSource === "remote",
      userRole,
      getStaffReport: () => getOrganizationReportData(organization.id),
      getPublicSummary: () =>
        getPublicOrganizationReportSummary(organization.id),
    }),
    pluginRole && coreDataScope.overview
      ? resolveOrganizationPluginSurfaces({
          organizationId: organization.id,
          surface: "organization.overview.cards",
          viewerRole: pluginRole,
          viewerUserId: pluginViewerUserId,
          target: { userId: user?.id ?? null },
          useAdminClient: true,
        })
      : Promise.resolve([]),
    coreDataScope.overview &&
    userRole === "admin" &&
    !organizationExperience &&
    previewSource !== "remote"
      ? readOrganizationSetupState(
          organization.id,
          allResolvedPlugins.some((plugin) => plugin.enabled),
        )
      : null,
  ]);
  const projects = projectResult?.data ?? [];
  const loadError = !formattedMembers
    ? "Couldn’t load members."
    : !projectResult
      ? "Couldn’t load projects."
      : undefined;
  const visiblePluginOverviewExtensions = pluginOverviewExtensions.filter(
    (surface) => isAllowedPluginSurface(surface.pluginKey),
  );
  const setupChecklist =
    setupState &&
    memberCount !== null &&
    projectResult &&
    coreDataScope.projects
      ? deriveOrganizationSetupChecklist({
          ...setupState,
          organizationId: organization.id,
          organizationSlug: organization.username ?? organization.id,
          hasLogo: Boolean(organization.logo_url),
          hasDescription: Boolean(organization.description?.trim()),
          hasType: Boolean(organization.type),
          memberCount,
          projectCount: projects.length,
        })
      : null;

  return (
    <div className="relative flex w-full flex-col">
      {/*
        Decorative wash behind the organization identity. It carries the brand
        green rather than the AA-tuned --primary, and fades into the page.
      */}
      <div
        aria-hidden="true"
        className={cn(
          "from-brand/15 via-brand/5 to-background/0 before:to-background pointer-events-none absolute inset-x-0 top-0 bg-linear-to-br before:absolute before:inset-0 before:bg-linear-to-b before:from-transparent before:content-['']",
          navOverrides.compactHeader ? "min-h-40" : "min-h-72",
        )}
      />
      <div
        className={cn(
          "relative z-10 mx-auto flex w-full flex-col px-4 pb-8 sm:px-6",
          // A plugin workspace keeps its wider canvas so its dense tables do not
          // re-wrap; generic organizations use the wider workspace container.
          navOverrides.compactHeader
            ? "max-w-7xl gap-4 pt-4 sm:pt-5"
            : "max-w-screen-2xl gap-6 pt-6 sm:pt-8",
        )}
      >
        {previewSource === "remote" && (
          <Alert variant="warning">
            <AlertDescription>
              Remote preview mode is active (read-only). Member and org data
              shown here comes from remote, but all edits still apply to local
              data.
            </AlertDescription>
          </Alert>
        )}
        <OrganizationHeader
          organization={organizationForDisplay}
          userRole={userRole}
          memberCount={memberCount ?? 0}
          showMemberCount={memberCount !== null}
          showInviteAction={!navOverrides.hideInviteAction}
          showProjectAction={!navOverrides.hideProjectAction}
          showMembersLink={
            availableEmbeddedTabs.includes("members") &&
            !navOverrides.coreTabReplacements?.members
          }
          compact={navOverrides.compactHeader}
        />

        {setupChecklist?.shouldShow && (
          <OrganizationSetupChecklist
            organizationId={organization.id}
            checklist={setupChecklist}
          />
        )}

        {/*
        Entity navigation and its active pane. Compact plugin workspaces share
        a sheet; generic organizations place their sections on the page.
      */}
        <div
          className={cn(
            // Only compact plugin workspaces use a sheet from tablet width.
            // Generic organization tabs and panes sit directly on the page.
            navOverrides.compactHeader &&
              "sm:bg-card sm:rounded-xl sm:border sm:p-4 sm:shadow-(--card-shadow)",
          )}
        >
          <OrganizationTabs
            sheetsWorkerEnabled={
              process.env.ORG_SHEET_SYNC_WORKER_ENABLED === "true"
            }
            organization={organizationForDisplay}
            members={formattedMembers ?? []}
            memberCount={memberCount}
            projects={projects}
            loadError={loadError}
            organizerTools={
              userRole === "admin" &&
              !organizationExperience &&
              previewSource !== "remote"
            }
            showProjectSummary={coreDataScope.projects}
            userRole={userRole}
            currentUserId={
              previewSource === "remote" ? undefined : effectiveUserId
            }
            reportSummary={reportSummary}
            organizationSlug={organizationForDisplay.username}
            organizationCreatedLabel={organizationCreatedLabel}
            canViewMembers={canViewMembers}
            pluginOverviewExtensions={visiblePluginOverviewExtensions}
            pluginTabs={activePluginTabs}
            pluginRouteTabs={pluginRouteTabs}
            pluginNavigationOverrides={navOverrides}
          />
        </div>
      </div>
    </div>
  );
}
