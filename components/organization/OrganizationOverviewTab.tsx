"use client";

import { useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import Link from "next/link";

import { StatStrip } from "@/components/layout/SettingsSection";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { ProjectStatusBadge } from "@/components/ui/status-badge";
import { TabsContent } from "@/components/ui/tabs";
import { formatOrganizationWebsiteDisplay } from "@/lib/organization/website";
import type {
  Organization,
  Project,
  ResolvedOrganizationPluginSurface,
} from "@/types";
import { getProjectStatus } from "@/utils/project";
import { EmptyStateIcon } from "./EmptyStateIcon";
import {
  formatOrganizationTypeLabel,
  organizationWebsiteHref,
} from "./organization-type-label";

export type ProjectReadState = "ready" | "hidden" | "too_large" | "unavailable";
const failures = {
  members: ["We could not load the member list.", "Retry members"],
  unavailable: [
    "We could not load this organization's projects.",
    "Retry projects",
  ],
  hours: ["We could not load volunteer hours for this period.", "Retry hours"],
} as const;

export function OrganizationDataNotice({
  kind,
}: {
  kind: keyof typeof failures | "too_large";
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Alert variant="warning">
      <AlertDescription>
        {kind === "too_large" ? (
          <span>
            This organization has too many projects to load together.{" "}
            <a className="underline" href="mailto:contact@lets-assist.com">
              Contact support
            </a>{" "}
            for help.
          </span>
        ) : (
          <>
            {failures[kind][0]}
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => startTransition(() => router.refresh())}
            >
              {pending ? "Refreshing…" : failures[kind][1]}
            </Button>
          </>
        )}
      </AlertDescription>
    </Alert>
  );
}

type Props = {
  organization: Organization & { website?: string | null };
  organizationCreatedLabel: string;
  projects: Project[];
  projectState?: ProjectReadState;
  memberCount: number | null;
  totalHours: number | null;
  reportPeriod?: string;
  pluginOverviewExtensions: ResolvedOrganizationPluginSurface[];
  userRole: string | null;
  /** Where "View all" goes. Omitted when the organization has no Projects tab. */
  projectsHref?: string;
  emailPreferencesHref?: string;
  /** Demo-only slot: extra admin controls shown on the landing page mockup. */
  demoAdminToolsContent?: ReactNode;
};

const RECENT_PROJECT_LIMIT = 4;

export function OrganizationOverviewTab({
  organization,
  organizationCreatedLabel,
  projects,
  projectState = "ready",
  memberCount,
  totalHours,
  reportPeriod,
  pluginOverviewExtensions,
  userRole,
  projectsHref,
  emailPreferencesHref,
  demoAdminToolsContent,
}: Props) {
  const availableProjects = projectState === "ready" ? projects : [];
  const statusCounts = { upcoming: 0, completed: 0, cancelled: 0 };
  for (const project of availableProjects) {
    const status = getProjectStatus(project);
    if (status in statusCounts) {
      statusCounts[status as keyof typeof statusCounts] += 1;
    }
  }

  const stats = [
    ...(memberCount === null
      ? []
      : [{ label: "Members", value: memberCount.toLocaleString() }]),
    {
      label: "Total hours",
      value: totalHours === null ? "N/A" : `${totalHours.toFixed(1)}h`,
      helper: reportPeriod,
    },
    ...(projectState === "ready"
      ? [
          { label: "Projects", value: projects.length.toLocaleString() },
          { label: "Upcoming", value: statusCounts.upcoming.toLocaleString() },
          {
            label: "Completed",
            value: statusCounts.completed.toLocaleString(),
          },
        ]
      : []),
    ...(statusCounts.cancelled > 0
      ? [
          {
            label: "Cancelled",
            value: statusCounts.cancelled.toLocaleString(),
          },
        ]
      : []),
  ];

  const canCreateProjects = userRole === "admin" || userRole === "staff";
  const typeLabel = formatOrganizationTypeLabel(organization.type);
  const recentProjects = availableProjects.slice(0, RECENT_PROJECT_LIMIT);

  return (
    <TabsContent value="overview" className="grid gap-6">
      <StatStrip items={stats} />
      {totalHours === null && <OrganizationDataNotice kind="hours" />}
      {projectState !== "ready" && projectState !== "hidden" && (
        <OrganizationDataNotice kind={projectState} />
      )}

      <div
        className={
          projectState === "ready"
            ? "grid items-start gap-6 lg:grid-cols-3"
            : "grid gap-6"
        }
      >
        {projectState === "ready" && (
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Recent projects</CardTitle>
              {projectsHref && projects.length > 0 ? (
                <CardAction>
                  <Button
                    variant="ghost"
                    size="sm"
                    nativeButton={false}
                    render={<Link href={projectsHref} scroll={false} />}
                  >
                    View all
                  </Button>
                </CardAction>
              ) : null}
            </CardHeader>
            <CardContent>
              {recentProjects.length > 0 ? (
                <ItemGroup className="-mx-2 gap-0">
                  {recentProjects.map((project) => (
                    <Item
                      key={project.id}
                      size="sm"
                      // No wrap: a long unbroken title shrinks and clamps
                      // instead of pushing the status onto its own line.
                      className="flex-nowrap px-2"
                      render={<Link href={`/projects/${project.id}`} />}
                    >
                      <ItemContent className="min-w-0">
                        {/* The title clamps itself: two lines on a phone, where
                          the status badge leaves it little room, and one from
                          `sm` up. */}
                        <ItemTitle className="w-full line-clamp-none">
                          <span className="min-w-0 line-clamp-2 wrap-break-word sm:line-clamp-1">
                            {project.title}
                          </span>
                        </ItemTitle>
                        {project.location ? (
                          <ItemDescription className="line-clamp-1">
                            {project.location}
                          </ItemDescription>
                        ) : null}
                      </ItemContent>
                      <ItemActions className="shrink-0">
                        <ProjectStatusBadge
                          status={getProjectStatus(project)}
                          size="sm"
                        />
                      </ItemActions>
                    </Item>
                  ))}
                </ItemGroup>
              ) : (
                <Empty className="p-6">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <EmptyStateIcon name="folders" />
                    </EmptyMedia>
                    <EmptyTitle>No projects to display</EmptyTitle>
                    <EmptyDescription>
                      Projects shared with you appear here.
                    </EmptyDescription>
                  </EmptyHeader>
                  {canCreateProjects ? (
                    <EmptyContent>
                      <Button
                        variant="outline"
                        nativeButton={false}
                        render={
                          <Link
                            href={`/projects/create?org=${organization.id}`}
                          />
                        }
                      >
                        New project
                      </Button>
                    </EmptyContent>
                  ) : null}
                </Empty>
              )}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>About</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <p className="leading-relaxed wrap-break-word">
              {organization.description || "No description provided."}
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              {typeLabel ? (
                <>
                  <dt className="text-muted-foreground">Type</dt>
                  <dd className="min-w-0 truncate">{typeLabel}</dd>
                </>
              ) : null}
              {organization.website ? (
                <>
                  <dt className="text-muted-foreground">Website</dt>
                  <dd className="min-w-0">
                    <a
                      href={organizationWebsiteHref(organization.website)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary block truncate underline-offset-4 hover:underline"
                    >
                      {formatOrganizationWebsiteDisplay(organization.website)}
                    </a>
                  </dd>
                </>
              ) : null}
              <dt className="text-muted-foreground">Created</dt>
              <dd className="min-w-0 truncate">{organizationCreatedLabel}</dd>
            </dl>
            {emailPreferencesHref && (
              <Link
                className="text-primary text-sm underline-offset-4 hover:underline"
                href={emailPreferencesHref}
              >
                Event email preferences
              </Link>
            )}
            {userRole === "admin" && demoAdminToolsContent ? (
              <div className="flex flex-wrap gap-2">
                {demoAdminToolsContent}
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {pluginOverviewExtensions.map((surface) => (
        <div key={surface.pluginKey}>{surface.node}</div>
      ))}
    </TabsContent>
  );
}
