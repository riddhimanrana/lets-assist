import { readOrganizationProjects } from "./server/organization-project-read";
import { safeConsole } from "@/lib/safe-console";
import { getPublicOrganizationForRender } from "./server/public-organization-read";
import { loadVisibleOrganizationReport } from "./server/overview-report-read";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { formatUtcCalendarDateLabel } from "@/lib/date-format";
import { getOrganizationMemberProfiles } from "@/lib/profile/visible";
import { getPublicProfilesByIds } from "@/lib/profile/public";
import { Metadata } from "next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import OrganizationHeader from "@/components/organization/OrganizationHeader";
import OrganizationSetupChecklist from "@/components/organization/OrganizationSetupChecklist";
import { loadOrganizationSetupChecklist } from "./server/setup-checklist-query";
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

type OrganizationMemberRow = {
  id: string;
  role: "admin" | "staff" | "member";
  joined_at: string;
  user_id: string;
  organization_id: string;
};

type ProfileRow = {
  id: string;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
};

type FormattedOrganizationMember = OrganizationMemberRow & {
  profiles: ProfileRow | null;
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
      : Promise.resolve({ data: null }),
    resolveOrganizationPluginExperiences([organization.id]),
  ]);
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
  const coreDataScope = getOrganizationCoreDataScope({
    canViewMembers,
    navigation: navOverrides,
  });

  let memberCount = organization.public_member_count ?? 0;

  // Hidden core tabs do not need the platform member list or profile lookup.
  let formattedMembers: FormattedOrganizationMember[] = [];

  if (coreDataScope.memberRows) {
    const memberSource = userRole
      ? readClient.from("organization_members")
      : readClient.from("organization_public_member_read_model");
    const { data: membersData, error: membersError } = (await memberSource
      .select("id, role, joined_at, user_id, organization_id")
      .eq("organization_id", organization.id)
      .order("role", { ascending: false })) as {
      data: OrganizationMemberRow[] | null;
      error: { message: string } | null;
    };

    if (membersError) {
      safeConsole.error("Error fetching organization members:", membersError);
    }

    memberCount = membersData?.length ?? memberCount;

    // Get the list of user IDs
    const userIds = membersData?.map((member) => member.user_id) || [];

    // No need to query profiles if there are no members
    let profilesData: ProfileRow[] = [];
    if (userIds.length > 0) {
      const { data: profiles, error: profilesError } =
        (await getPublicProfilesByIds(userIds)) as {
          data: ProfileRow[] | null;
          error: { message?: string } | null;
        };

      if (profilesError) {
        safeConsole.error("Error fetching member profiles:", profilesError);
      } else {
        profilesData = profiles || [];
        if (previewSource !== "remote" && userRole) {
          const privateProfiles = await getOrganizationMemberProfiles(
            organization.id,
            userIds,
          );
          const byId = new Map(
            profilesData.map((profile) => [profile.id, profile]),
          );
          for (const profile of privateProfiles.data ?? [])
            byId.set(profile.id, profile);
          profilesData = [...byId.values()];
        }
      }
    }

    // Combine the data
    formattedMembers =
      membersData?.map((member) => {
        const profile =
          profilesData.find((p) => p.id === member.user_id) ||
          (previewSource === "remote"
            ? {
                id: member.user_id,
                username: `remote_${member.user_id.slice(0, 8)}`,
                full_name: `Remote ${member.role.charAt(0).toUpperCase() + member.role.slice(1)}`,
                avatar_url: null,
              }
            : null);
        return {
          ...member,
          profiles: profile,
        };
      }) || [];
  }

  // Get organization projects
  const { data: projects } =
    organizationExperience?.projects === "hidden" || !coreDataScope.projects
      ? { data: [] }
      : await readOrganizationProjects(readClient, organization.id, userRole);

  const organizationCreatedLabel = formatUtcCalendarDateLabel(
    organization.created_at,
  );
  const [reportSummary, pluginOverviewExtensions] = await Promise.all([
    loadVisibleOrganizationReport({
      hidden: navOverrides.hideOverviewTab === true,
      userRole,
      getStaffReport: () => getOrganizationReportData(organization.id),
      getPublicSummary: () =>
        getPublicOrganizationReportSummary(organization.id),
    }),
    pluginRole && !navOverrides.hideOverviewTab
      ? resolveOrganizationPluginSurfaces({
          organizationId: organization.id,
          surface: "organization.overview.cards",
          viewerRole: pluginRole,
          viewerUserId: pluginViewerUserId,
          target: { userId: user?.id ?? null },
          useAdminClient: true,
        })
      : Promise.resolve([]),
  ]);
  const allowedPluginSurfaces = navOverrides.pluginSurfaceAllowlist;
  const isAllowedPluginSurface = (pluginKey: string) =>
    !allowedPluginSurfaces?.length || allowedPluginSurfaces.includes(pluginKey);
  const visiblePluginOverviewExtensions = pluginOverviewExtensions.filter(
    (surface) => isAllowedPluginSurface(surface.pluginKey),
  );
  const pluginTabs = pluginTabsContributions
    .filter((contribution) => isAllowedPluginSurface(contribution.pluginKey))
    .flatMap((c) => c.behavior);
  // Admins get a setup checklist until the organization is configured or they
  // dismiss it. Everything but the dismissal flag comes from data already
  // loaded above, so this is one narrow read and only for admins.
  //
  // Skipped when a plugin owns this organization's page chrome. The checklist
  // is a platform onboarding surface, and an organization running a plugin
  // workspace has its own onboarding; rendering both also adds height above the
  // workspace, which is enough to introduce a scrollbar and re-wrap rows inside
  // it.
  const setupChecklist =
    userRole === "admin" && !organizationExperience
      ? await loadOrganizationSetupChecklist({
          organizationId: organization.id,
          organizationSlug: organization.username ?? organization.id,
          logoUrl: organization.logo_url ?? null,
          description: organization.description ?? null,
          type: organization.type ?? null,
          memberCount,
          projectCount: projects?.length ?? 0,
        })
      : null;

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
          memberCount={memberCount}
          showMemberCount={!navOverrides.hideMemberCount}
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
            calendarWorkerEnabled={
              process.env.ORG_CALENDAR_SYNC_WORKER_ENABLED !== "false"
            }
            sheetsWorkerEnabled={
              process.env.ORG_SHEET_SYNC_WORKER_ENABLED === "true"
            }
            organization={organizationForDisplay}
            members={formattedMembers}
            projects={projects || []}
            userRole={userRole}
            currentUserId={effectiveUserId}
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
