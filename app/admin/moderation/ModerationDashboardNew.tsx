"use client";

import { useMemo } from "react";
import { Loader2 } from "lucide-react";

import { SparklesIcon, useAnimatedIcon } from "@/components/icons/animated";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatStrip } from "@/components/layout/SettingsSection";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TooltipProvider } from "@/components/ui/tooltip";

import { AdminPage } from "../components/AdminPage";
import { getReportColumns, getFlaggedColumns } from "./columns";
import { formatSafeDate } from "./dashboard-format";
import type {
  ContentReport,
  FlaggedContent,
  FlaggedFilter,
  ModerationStats,
  ReportsStats,
} from "./dashboard-types";
import { DataTable } from "./data-table";
import { FlagDetailDialog } from "./FlagDetailDialog";
import { ModerationQueue } from "./ModerationQueue";
import { ReportDetailSheet } from "./ReportDetailSheet";
import { ScanProgressDialog } from "./ScanProgressDialog";
import type { CanonicalReportStatus } from "./report-status";
import { useModerationDashboard } from "./use-moderation-dashboard";

export default function ModerationDashboard({
  initialStats,
  initialFlagged,
  initialReports,
  initialReportsStats,
  initialTab,
  initialReportFilter,
  moreFlags,
  moreReports,
}: {
  initialTab: "reports" | "flagged";
  initialReportFilter: CanonicalReportStatus;
  moreFlags: boolean;
  moreReports: boolean;
  initialStats: Omit<ModerationStats, "monthlyActivity">;
  initialFlagged: FlaggedContent[];
  initialReports: ContentReport[];
  initialReportsStats: ReportsStats;
}) {
  const stats = initialStats;
  const reportsStats = initialReportsStats;
  const dashboard = useModerationDashboard({
    initialFlagged,
    initialReports,
    moreFlags,
    moreReports,
    initialReportFilter,
  });
  const {
    flags,
    reports,
    isScanActive,
    scanProgress,
    setSelectedReport,
    setSelectedFlag,
  } = dashboard;
  const scanIcon = useAnimatedIcon();

  const automationLastRunLabel = stats.lastAutomationAt
    ? formatSafeDate(stats.lastAutomationAt, "PPP p")
    : "No AI activity recorded";

  const reportColumns = useMemo(
    () => getReportColumns(setSelectedReport),
    [setSelectedReport],
  );

  const flaggedColumns = useMemo(
    () => getFlaggedColumns(setSelectedFlag),
    [setSelectedFlag],
  );

  return (
    <TooltipProvider>
      <AdminPage>
        <PageHeader
          title="Content moderation"
          description="Review reports and automated flags before taking action."
          meta={
            <>
              <span>Latest AI activity: {automationLastRunLabel}</span>
            </>
          }
          actions={
            <Button
              onClick={dashboard.handleRunAiScan}
              disabled={isScanActive}
              {...scanIcon.triggerProps}
            >
              {isScanActive ? (
                <Loader2
                  data-icon="inline-start"
                  className="motion-safe:animate-spin"
                />
              ) : (
                <SparklesIcon
                  ref={scanIcon.ref}
                  size={16}
                  aria-hidden="true"
                  data-icon="inline-start"
                />
              )}
              {isScanActive ? "Scanning..." : "Run AI scan now"}
            </Button>
          }
        />

        <StatStrip
          items={[
            {
              label: "Pending reports",
              value: stats.pendingReports,
              helper: "Reports waiting for moderator decisions",
            },
            {
              label: "Pending flags",
              value: stats.pendingFlags,
              helper: "AI and system flags awaiting review",
            },
            {
              label: "Resolved cases",
              value: stats.resolved,
              helper: "Reports and flags closed by moderation decisions",
            },
            {
              label: "AI approved actions",
              value: stats.aiApproved,
              helper: "Times moderators accepted AI recommendations",
            },
            {
              label: "High priority, all time",
              value: stats.critical,
              helper: `${stats.automationLast24h} AI outputs in 24h · ${stats.recentWeek} received in 7 days`,
            },
          ]}
        />

        <ScanProgressDialog
          open={isScanActive}
          onOpenChange={(open) =>
            !open && !scanProgress && dashboard.setIsScanActive(false)
          }
          scanProgress={scanProgress}
          scanResults={dashboard.scanResults}
        />

        <Tabs defaultValue={initialTab} className="min-w-0 gap-6">
          <TabsList
            variant="line"
            className="h-auto max-w-full flex-wrap border-b"
          >
            <TabsTrigger value="reports" className="flex-none">
              Reports ({stats.pendingReports})
            </TabsTrigger>
            <TabsTrigger value="flagged" className="flex-none">
              Flags ({stats.pendingFlags})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="reports">
            <ModerationQueue<CanonicalReportStatus>
              title="User reports"
              description={`Manual reports with AI analysis. ${reportsStats.resolved} reports resolved so far.`}
              filter={reports.filter}
              filters={[
                {
                  value: "pending",
                  label: `Pending (${stats.pendingReports})`,
                },
                { value: "under_review", label: "In review" },
                { value: "escalated", label: "Escalated" },
                { value: "resolved", label: "Resolved" },
                { value: "dismissed", label: "Dismissed" },
              ]}
              onFilterChange={(next) => void reports.load(next)}
              isLoading={reports.loading}
              isEmpty={reports.items.length === 0}
              error={reports.error}
              onRetry={reports.reload}
              page={reports.page}
              hasMore={reports.hasMore}
              onPageChange={reports.changePage}
              emptyTitle="No reports on this page"
              emptyDescription={`No more reports in the ${reports.filter.replace("_", " ")} queue right now.`}
            >
              <DataTable
                columns={reportColumns}
                data={reports.items}
                searchKey="reason"
                rowNoun="report"
              />
            </ModerationQueue>
          </TabsContent>

          <TabsContent value="flagged">
            <ModerationQueue<FlaggedFilter>
              title="AI and system flags"
              description="Content flagged for human review"
              filter={flags.filter}
              filters={[
                { value: "pending", label: `Pending (${stats.pendingFlags})` },
                { value: "blocked", label: "Blocked" },
                { value: "confirmed", label: "Confirmed" },
                { value: "dismissed", label: "Dismissed" },
              ]}
              onFilterChange={(next) => void flags.load(next)}
              isLoading={flags.loading}
              isEmpty={flags.items.length === 0}
              error={flags.error}
              onRetry={flags.reload}
              page={flags.page}
              hasMore={flags.hasMore}
              onPageChange={flags.changePage}
              emptyTitle="No flags on this page"
              emptyDescription={`No more flags in the ${flags.filter} queue.`}
            >
              <DataTable
                columns={flaggedColumns}
                data={flags.items}
                searchKey="content_details"
                rowNoun="flag"
              />
            </ModerationQueue>
          </TabsContent>
        </Tabs>

        <FlagDetailDialog
          selectedFlag={dashboard.selectedFlag}
          onClose={() => setSelectedFlag(null)}
          isActionLoading={dashboard.isActionLoading}
          handleRunAiReviewForFlag={dashboard.handleRunAiReviewForFlag}
          handleFlagStatusUpdate={dashboard.handleFlagStatusUpdate}
        />

        <ReportDetailSheet
          selectedReport={dashboard.selectedReport}
          onClose={() => setSelectedReport(null)}
          isActionLoading={dashboard.isActionLoading}
          handleReportAiApproval={dashboard.handleReportAiApproval}
          handleReportStatusChange={dashboard.handleReportStatusChange}
          handleManualReportAction={dashboard.handleManualReportAction}
        />
      </AdminPage>
    </TooltipProvider>
  );
}
