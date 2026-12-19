import { ReadLoadError } from "@/components/projects/ReadLoadError";
import type { ReactNode } from "react";
import Link from "next/link";
import { UpcomingShifts } from "./UpcomingShifts";
import { Award, ChevronRight } from "lucide-react";

import { PageHeader, SectionHeader } from "@/components/layout/PageHeader";
import { StatStrip } from "@/components/layout/SettingsSection";
import { EmptyStateIcon } from "@/components/organization/EmptyStateIcon";
import { PluginDashboardCard } from "@/components/plugins/PluginDashboardCard";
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
import type { PlatformDashboardCard } from "@/types";
import { ActivityChart } from "./ActivityChart";
import { AddVolunteerHoursModal } from "./AddVolunteerHoursModal";
import { HoursFilterProvider } from "./HoursFilters";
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
  const hasUnrecognized = uiCertificates.some((row) => row.isUnrecognized);
  const stats = [
    {
      label: "Verified hours",
      value: formatTotalDuration(statistics.totalHours),
      helper: "Let's Assist verified",
    },
    {
      label: hasUnrecognized ? "Unverified hours" : "Self-reported",
      value: formatTotalDuration(selfReportedHours),
      helper: hasUnrecognized
        ? "Includes records with unknown sources"
        : "Unverified hours",
    },
    {
      label: "Projects",
      value: statistics.totalProjects,
      helper: "Completed",
    },
    {
      label: "Active shifts",
      value: sessionsUnavailable ? "—" : upcomingSessions.length,
      helper: (
        <Link
          href="/projects?tab=volunteering"
          aria-label="See my volunteer projects"
          className="hover:text-foreground -my-2.5 inline-flex min-h-9 items-center gap-0.5 transition-colors"
        >
          My projects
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
        description="Review your shifts, track goals and export service records."
        actions={<AddVolunteerHoursModal />}
      />

      <HoursFilterProvider key={user.id}>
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

            <UpcomingShifts
              sessions={upcomingSessions}
              unavailable={sessionsUnavailable}
            />
            <div className="grid items-start gap-6 lg:grid-cols-3">
              <div className="grid min-w-0 gap-6 lg:col-span-2">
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
                            key={org.name}
                            className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                          >
                            <DashboardAvatar
                              name={org.name}
                              src={org.logoUrl}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium">{org.name}</p>
                              <p className="text-muted-foreground text-sm">
                                {org.projects}{" "}
                                {org.projects === 1 ? "project" : "projects"} •{" "}
                                {formatTotalDuration(org.hours)}
                              </p>
                            </div>
                            <ProgressCircle
                              label={`${org.name} share of volunteer hours`}
                              value={
                                statistics.totalHours > 0
                                  ? (org.hours / statistics.totalHours) * 100
                                  : 0
                              }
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
                        <EmptyContent>
                          <Link
                            href="/organization"
                            className={buttonVariants({ variant: "outline" })}
                          >
                            Explore organizations
                          </Link>
                        </EmptyContent>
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
              </div>
            </div>
          </TabsContent>

          <TabsContent value="hours" className="grid gap-6">
            <SectionHeader
              title="All volunteer hours"
              description="Review verified hours and the time you added yourself."
              actions={
                <Badge variant="outline">
                  <Award aria-hidden="true" />
                  {uiCertificates.length}{" "}
                  {uiCertificates.length === 1 ? "record" : "records"}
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
      </HoursFilterProvider>
    </div>
  );
}
