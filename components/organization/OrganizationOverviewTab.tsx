"use client";

import type { ReactNode } from "react";
import { useOrganizationPreview } from "./organization-preview";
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
import type { Organization, ResolvedOrganizationPluginSurface } from "@/types";
import {
  organizationProjectList,
  RECENT_PROJECT_LIMIT,
  organizationProjectNotes,
  organizationProjectTime,
  type OrganizationProject,
} from "@/lib/organization/project-list";
import { OrganizationProjectActions } from "./OrganizationProjectActions";
import { OrganizerShortcuts } from "./OrganizerShortcuts";
import { EmptyStateIcon } from "./EmptyStateIcon";
import {
  formatOrganizationTypeLabel,
  organizationWebsiteHref,
} from "./organization-type-label";

type Props = {
  organization: Organization & { website?: string | null };
  organizationCreatedLabel: string;
  projects: OrganizationProject[];
  currentUserId?: string;
  organizerTools?: boolean;
  showProjectSummary?: boolean;
  memberCount: number | null;
  totalHours: number | null;
  hoursScope?: "public" | "organization";
  pluginOverviewExtensions: ResolvedOrganizationPluginSurface[];
  userRole: string | null;
  /** Where "View all" goes. Omitted when the organization has no Projects tab. */
  projectsHref?: string;
  emailPreferencesHref?: string;
  /** Demo-only slot: extra admin controls shown on the landing page mockup. */
  demoAdminToolsContent?: ReactNode;
};

export function OrganizationOverviewTab({
  organization,
  organizationCreatedLabel,
  projects,
  currentUserId,
  organizerTools = false,
  showProjectSummary = true,
  memberCount,
  totalHours,
  hoursScope,
  pluginOverviewExtensions,
  userRole,
  projectsHref,
  emailPreferencesHref,
  demoAdminToolsContent,
}: Props) {
  const preview = useOrganizationPreview();
  const entries = organizationProjectList(projects);
  const counts = { upcoming: 0, "in-progress": 0, completed: 0, cancelled: 0 };
  for (const entry of entries) counts[entry.status]++;
  const stats = [
    ...(memberCount === null
      ? []
      : [
          {
            label: userRole ? "Members" : "Listed members",
            value: memberCount.toLocaleString("en-US"),
          },
        ]),
    ...(showProjectSummary
      ? [
          {
            label:
              hoursScope === "organization" ? "Hours logged" : "Verified hours",
            value: totalHours === null ? "—" : `${totalHours.toFixed(1)}h`,
            helper:
              totalHours === null
                ? "Unavailable"
                : preview
                  ? "Sample projects"
                  : hoursScope === "organization"
                    ? "12 months · includes pending"
                    : "12 months · public projects",
          },
        ]
      : []),
    ...(showProjectSummary
      ? [
          { label: "Projects", value: projects.length.toLocaleString() },
          ...(counts["in-progress"]
            ? [
                {
                  label: "In progress",
                  value: counts["in-progress"].toLocaleString(),
                },
              ]
            : []),
          { label: "Upcoming", value: counts.upcoming.toLocaleString() },
          { label: "Completed", value: counts.completed.toLocaleString() },
          ...(counts.cancelled
            ? [{ label: "Cancelled", value: counts.cancelled.toLocaleString() }]
            : []),
        ]
      : []),
  ];

  const canCreateProjects = userRole === "admin" || userRole === "staff";
  const typeLabel = formatOrganizationTypeLabel(organization.type);
  const recentProjects = entries.slice(0, RECENT_PROJECT_LIMIT);
  const hasUpcoming = recentProjects.some(
    (entry) =>
      entry.window && ["in-progress", "upcoming"].includes(entry.status),
  );

  return (
    <TabsContent value="overview" className="grid gap-6">
      <StatStrip items={stats} />

      <div
        className={
          showProjectSummary
            ? "grid min-w-0 items-start gap-6 lg:grid-cols-3"
            : "grid min-w-0 gap-6"
        }
      >
        {showProjectSummary && (
          <Card className="min-w-0 lg:col-span-2">
            <CardHeader>
              <CardTitle>
                {hasUpcoming ? "Project schedule" : "Recent projects"}
              </CardTitle>
              {projectsHref && projects.length > 0 ? (
                <CardAction>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={preview?.viewAllProjects}
                    render={
                      preview ? undefined : (
                        <Link href={projectsHref} scroll={false} />
                      )
                    }
                  >
                    View all
                  </Button>
                </CardAction>
              ) : null}
            </CardHeader>
            <CardContent>
              {recentProjects.length > 0 ? (
                <ItemGroup className="-mx-2 gap-0">
                  {recentProjects.map((entry) => {
                    const { project, status } = entry;
                    const timing = organizationProjectTime(entry);
                    const notes = organizationProjectNotes(project);
                    return (
                      <div
                        className="min-w-0 border-b py-1 last:border-0"
                        key={project.id}
                      >
                        <Item
                          size="sm"
                          // No wrap: a long unbroken title shrinks and clamps
                          // instead of pushing the status onto its own line.
                          className="flex-nowrap px-2"
                          render={
                            preview ? (
                              <button
                                type="button"
                                className="w-full text-left"
                                onClick={() => preview.openProject(project.id)}
                              />
                            ) : (
                              <Link
                                href={`/projects/${project.id}`}
                                prefetch={false}
                              />
                            )
                          }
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
                            {timing && (
                              <ItemDescription className="line-clamp-2 text-foreground">
                                {timing}
                              </ItemDescription>
                            )}
                            {notes && (
                              <ItemDescription className="line-clamp-2 font-medium">
                                {notes}
                              </ItemDescription>
                            )}
                            {project.location ? (
                              <ItemDescription className="line-clamp-1">
                                {project.location}
                              </ItemDescription>
                            ) : null}
                          </ItemContent>
                          <ItemActions className="shrink-0">
                            <ProjectStatusBadge status={status} size="sm" />
                          </ItemActions>
                        </Item>
                        <div className="px-2">
                          <OrganizationProjectActions
                            project={project}
                            organizationId={organization.id}
                            currentUserId={currentUserId}
                            userRole={userRole}
                          />
                        </div>
                      </div>
                    );
                  })}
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
                  {canCreateProjects && !preview ? (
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

        <Card className="min-w-0">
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
            {userRole === "admin" &&
              organizerTools &&
              !demoAdminToolsContent && (
                <OrganizerShortcuts
                  slug={organization.username || organization.id}
                />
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
