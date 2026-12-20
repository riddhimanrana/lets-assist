import { ReadLoadError } from "@/components/projects/ReadLoadError";
import type { ReactNode } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { tz } from "@date-fns/tz";
import { Award, ChevronRight } from "lucide-react";

import { PageHeader, SectionHeader } from "@/components/layout/PageHeader";
import { StatStrip } from "@/components/layout/SettingsSection";
import { EmptyStateIcon } from "@/components/organization/EmptyStateIcon";
import { PluginDashboardCard } from "@/components/plugins/PluginDashboardCard";
import { TimezoneBadge } from "@/components/shared/TimezoneBadge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  Card,
  CardContent,
  CardDescription,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { organizationCanonicalUrl } from "@/lib/organization/canonical-url";
import type { PlatformDashboardCard } from "@/types";
import { ActivityChart } from "./ActivityChart";
import { AddVolunteerHoursModal } from "./AddVolunteerHoursModal";
import { AllHoursSection } from "./AllHoursSection";
import type { VolunteerDashboardData } from "./dashboard-data";
import { formatHoursDuration as formatTotalDuration } from "@/lib/format/hours";
import { ExportSection } from "./ExportSection";
import { ProgressCircle } from "./ProgressCircle";
import { VolunteerGoals } from "./VolunteerGoals";
import { DashboardAvatar } from "./DashboardAvatar";

/** Page-level line tabs, sized like the organization profile's tab row. */
const PAGE_TAB_CLASS =
  "h-10 flex-none rounded-none px-3 group-data-[orientation=horizontal]/tabs:after:bottom-0";

export function VolunteerDashboardView({
  statistics,
  selfReportedHours,
  upcomingSessions,
  sessionsUnavailable,
  goals,
  user,
  profileIdentity,
  uiCertificates,
  pluginCards = [],
  ratingPrompt,
}: Omit<VolunteerDashboardData, "profileIdentity"> & {
  // Optional presentation data must not prevent access to hours or exports.
  profileIdentity?: VolunteerDashboardData["profileIdentity"] | null;
  pluginCards?: PlatformDashboardCard[];
  ratingPrompt?: ReactNode;
}) {
  const stats = [
    {
      label: "Verified hours",
      value: formatTotalDuration(statistics.totalHours),
      helper: "Let's Assist verified",
    },
    {
      label: "Self-reported",
      value: formatTotalDuration(selfReportedHours),
      helper: "Unverified hours",
    },
    {
      label: "Projects",
      value: statistics.totalProjects,
      helper: "Completed",
    },
    {
      label: "Upcoming",
      value: sessionsUnavailable ? "—" : upcomingSessions.length,
      helper: (
        <Link
          href="/projects"
          aria-label="See all upcoming projects"
          className="hover:text-foreground -my-2.5 inline-flex min-h-9 items-center gap-0.5 transition-colors"
        >
          Sessions
          <ChevronRight className="size-3" aria-hidden="true" />
        </Link>
      ),
    },
  ];

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-8 sm:px-6">
      <PageHeader
        media={
          <DashboardAvatar
            name={profileIdentity?.name.trim() || "Volunteer"}
            src={profileIdentity?.avatarUrl}
          />
        }
        title="Volunteer dashboard"
        description="Track your volunteering progress and achievements"
        actions={<AddVolunteerHoursModal />}
      />

      <Tabs defaultValue="overview" className="gap-6">
        <TabsList
          variant="line"
          className="gap-0 border-b p-0 group-data-horizontal/tabs:h-10"
        >
          <TabsTrigger value="overview" className={PAGE_TAB_CLASS}>
            Overview
          </TabsTrigger>
          <TabsTrigger value="hours" className={PAGE_TAB_CLASS}>
            All hours
          </TabsTrigger>
          <TabsTrigger value="export" className={PAGE_TAB_CLASS}>
            Export
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="grid gap-6">
          {/* Plugin-contributed organization cards: one full-width strip so a
              single card leaves no dead grid cells and several tile as rows. */}
          {pluginCards.length > 0 && (
            <Card className="gap-0 divide-y py-0">
              {pluginCards.map((card) => (
                <PluginDashboardCard
                  key={`${card.href}-${card.title}`}
                  card={card}
                />
              ))}
            </Card>
          )}

          <div data-tour-id="dashboard-stats">
            <StatStrip items={stats} />
          </div>

          <div className="grid items-stretch gap-6 lg:grid-cols-3">
            <div className="grid min-w-0 gap-6 lg:col-span-2 lg:grid-rows-2">
              <ActivityChart data={statistics.recentActivity} />

              <Card>
                <CardHeader>
                  <CardTitle>Organizations</CardTitle>
                  <CardDescription>
                    Formal organizations you&apos;ve volunteered with
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {statistics.organizations.length > 0 ? (
                    <ul className="divide-y">
                      {statistics.organizations.map((org) => (
                        <li
                          key={org.key}
                          className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                        >
                          <DashboardAvatar name={org.name} src={org.logoUrl} />
                          <div className="min-w-0 flex-1">
                            {org.slug ? (
                              <Link
                                href={organizationCanonicalUrl(org.slug, {})}
                                prefetch={false}
                                className="hover:text-primary flex min-h-6 items-center gap-1 rounded-sm font-medium hover:underline focus-visible:outline-2"
                              >
                                <span className="truncate">{org.name}</span>
                                <ChevronRight
                                  className="size-3 shrink-0"
                                  aria-hidden="true"
                                />
                              </Link>
                            ) : (
                              <p className="truncate font-medium">{org.name}</p>
                            )}
                            <p className="text-muted-foreground text-sm">
                              {org.projects > 0 && (
                                <>
                                  {org.projects}{" "}
                                  {org.projects === 1 ? "project" : "projects"}{" "}
                                  •{" "}
                                </>
                              )}
                              {formatTotalDuration(org.hours)}
                            </p>
                          </div>
                          <ProgressCircle
                            label={`${org.name} share of volunteer hours`}
                            value={(org.hours / statistics.totalHours) * 100}
                            size={40}
                            strokeWidth={4}
                            showLabel={false}
                          />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <Empty className="p-6">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <EmptyStateIcon name="users" />
                        </EmptyMedia>
                        <EmptyTitle>No organizations yet</EmptyTitle>
                        <EmptyDescription>
                          When you volunteer with formal organizations,
                          they&apos;ll appear here.
                        </EmptyDescription>
                      </EmptyHeader>
                    </Empty>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="grid min-w-0 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle>Volunteering goals</CardTitle>
                  <CardDescription>
                    Set and track your volunteering targets
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {goals === undefined ? (
                    <ReadLoadError title="Volunteer goals could not be loaded" />
                  ) : (
                    <VolunteerGoals
                      key={user.id + JSON.stringify(goals)}
                      initialGoals={goals}
                      certificates={uiCertificates}
                      userId={user.id}
                      totalHours={statistics.totalHours}
                      totalEvents={statistics.totalProjects}
                    />
                  )}
                </CardContent>
              </Card>

              <Card data-tour-id="dashboard-upcoming">
                <CardHeader>
                  <CardTitle>Upcoming sessions</CardTitle>
                  <CardDescription>
                    Your scheduled volunteer commitments
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {sessionsUnavailable ? (
                    <ReadLoadError title="Upcoming sessions could not be loaded" />
                  ) : upcomingSessions.length > 0 ? (
                    <TooltipProvider>
                      <ul className="-mr-2 max-h-80 divide-y overflow-y-auto pr-2">
                        {upcomingSessions.map((session) => (
                          <li
                            key={session.signupId}
                            className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                          >
                            <DashboardAvatar
                              name={session.projectTitle}
                              src={session.projectImage}
                              square
                            />
                            <div className="grid min-w-0 flex-1 gap-1">
                              <div className="flex items-start justify-between gap-3">
                                <Link
                                  href={`/projects/${session.projectId}`}
                                  className="hover:text-primary min-w-0 font-medium transition-colors"
                                >
                                  {session.projectTitle}
                                </Link>
                                <Badge
                                  variant={
                                    session.status === "approved"
                                      ? "success"
                                      : "warning"
                                  }
                                >
                                  {session.status === "approved"
                                    ? "Confirmed"
                                    : "Pending"}
                                </Badge>
                              </div>
                              <p className="text-muted-foreground text-sm">
                                {session.sessionDisplayName}
                              </p>
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-muted-foreground text-sm">
                                  {format(
                                    session.sessionStartTime,
                                    "MMM d, yyyy 'at' h:mm a",
                                    { in: tz(session.project_timezone) },
                                  )}
                                </p>
                                <Tooltip>
                                  <TooltipTrigger className="cursor-default">
                                    <TimezoneBadge
                                      timezone={session.project_timezone}
                                      date={session.sessionStartTime}
                                    />
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    <p className="text-xs">
                                      Times shown in this project&apos;s
                                      timezone.
                                    </p>
                                  </TooltipContent>
                                </Tooltip>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </TooltipProvider>
                  ) : (
                    <Empty className="p-6">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <EmptyStateIcon name="calendar-days" />
                        </EmptyMedia>
                        <EmptyTitle>No upcoming sessions</EmptyTitle>
                        <EmptyDescription>
                          You don&apos;t have any upcoming volunteer commitments
                        </EmptyDescription>
                      </EmptyHeader>
                      <EmptyContent>
                        <Link
                          href="/home"
                          className={cn(buttonVariants({ variant: "outline" }))}
                        >
                          Browse opportunities
                        </Link>
                      </EmptyContent>
                    </Empty>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="hours" className="grid gap-6">
          <SectionHeader
            title="All volunteer hours"
            description="Both verified and self-reported volunteer hours"
            actions={
              <Badge variant="outline">
                <Award aria-hidden="true" />
                {uiCertificates.length} total certificates
              </Badge>
            }
          />

          <AllHoursSection certificates={uiCertificates} />
          {ratingPrompt}
        </TabsContent>

        <TabsContent value="export" className="grid gap-6">
          {user.email ? (
            <ExportSection
              userEmail={user.email}
              certificatesData={uiCertificates}
            />
          ) : (
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>Export unavailable</EmptyTitle>
                <EmptyDescription>
                  This account has no email address. Your hours are still
                  available in All hours.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
