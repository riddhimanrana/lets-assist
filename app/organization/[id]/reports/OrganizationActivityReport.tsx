"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DateRange } from "@daypicker/react";
import { endOfDay, startOfDay, startOfMonth, subMonths } from "date-fns";
import { toast } from "sonner";
import { Download, RefreshCw } from "lucide-react";

import { SectionHeader } from "@/components/layout/PageHeader";
import { StatStrip } from "@/components/layout/SettingsSection";
import { Button } from "@/components/ui/button";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { Skeleton } from "@/components/ui/skeleton";

import {
  exportOrganizationReport,
  getOrganizationActivityReport,
  type ActivityReport,
} from "./actions";
import { ReportsCharts } from "./ReportsCharts";
import { ReportsTopProjects } from "./ReportsTopProjects";

export function OrganizationActivityReport({
  organizationId,
}: {
  organizationId: string;
}) {
  const [dateRange, setDateRange] = useState<DateRange | undefined>(() => ({
    from: startOfMonth(subMonths(new Date(), 11)),
    to: new Date(),
  }));
  const [reportData, setReportData] = useState<ActivityReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const exportLock = useRef(false);
  type ExportKind = "project-summary" | "monthly-summary";
  const [exporting, setExporting] = useState<ExportKind | null>(null);

  const dateRangeParam = useMemo(() => {
    if (!dateRange?.from) return undefined;
    return {
      from: startOfDay(dateRange.from).toISOString(),
      to: endOfDay(dateRange.to ?? dateRange.from).toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  }, [dateRange]);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);
    setReportData(null);
    async function read() {
      try {
        const result = await getOrganizationActivityReport(
          organizationId,
          dateRangeParam,
        );
        if (!current) return;
        if (!result.data || result.error)
          setError(result.error || "Could not load activity reports.");
        else setReportData(result.data);
      } catch {
        if (current) setError("Could not load activity reports.");
      } finally {
        if (current) setLoading(false);
      }
    }
    void read();
    return () => {
      current = false;
    };
  }, [organizationId, dateRangeParam, refresh]);

  async function downloadSummary(kind: ExportKind) {
    if (exportLock.current || !reportData || loading) return;
    exportLock.current = true;
    setExporting(kind);
    try {
      const result = await exportOrganizationReport(
        organizationId,
        kind,
        dateRangeParam,
      );
      if (result.error || !result.filename || result.csvData === undefined) {
        toast.error(result.error || "Could not export this report.");
        return;
      }
      const url = URL.createObjectURL(
        new Blob([result.csvData], { type: "text/csv;charset=utf-8" }),
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = result.filename;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error("Could not export this report.");
    } finally {
      exportLock.current = false;
      setExporting(null);
    }
  }

  const activeVolunteerCount = reportData?.metrics?.totalVolunteers ?? 0;
  const verifiedHours = reportData?.metrics?.verifiedHours ?? 0;
  const pendingHours = reportData?.metrics?.pendingHours ?? 0;
  const verifiedShare =
    reportData?.metrics?.totalHours && reportData.metrics.totalHours > 0
      ? Math.round((verifiedHours / reportData.metrics.totalHours) * 100)
      : 0;

  const statValue = (value: string | number) =>
    loading ? <Skeleton className="h-7 w-14" /> : value;

  return (
    <div className="grid gap-6">
      <SectionHeader
        title="Activity report"
        description="Awards count on their issue date. Unpublished attendance counts on the check-in date. Pending hours also include self-reported entries."
        actions={
          <>
            <DateRangePicker
              showQuickSelect
              value={dateRange}
              onChange={(range) => {
                if (range?.from) setDateRange(range);
              }}
              className="w-auto"
            />
            <Button
              variant="outline"
              size="icon"
              aria-label="Refresh report"
              onClick={() => setRefresh((value) => value + 1)}
              disabled={loading}
            >
              <RefreshCw
                className={loading ? "motion-safe:animate-spin" : undefined}
              />
            </Button>
          </>
        }
      />

      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error} Use Refresh report to try again.
        </p>
      ) : (
        <>
          <StatStrip
            items={[
              {
                label: "Total hours",
                value: statValue(
                  (reportData?.metrics?.totalHours ?? 0).toFixed(1),
                ),
                helper: "Hours logged",
              },
              {
                label: "Volunteers",
                value: statValue(activeVolunteerCount),
                helper: "Registered and guest",
              },
              {
                label: "Projects",
                value: statValue(reportData?.metrics?.totalProjects ?? 0),
                helper: "All organization projects",
              },
              {
                label: "Average hours",
                value: statValue(
                  reportData?.metrics && reportData.metrics.totalVolunteers > 0
                    ? (
                        (reportData.metrics.totalHours ?? 0) /
                        reportData.metrics.totalVolunteers
                      ).toFixed(1)
                    : "0.0",
                ),
                helper: "Per volunteer",
              },
              {
                label: "Verified",
                value: statValue(`${verifiedShare}%`),
                helper: `${verifiedHours.toFixed(1)} verified hours`,
              },
              {
                label: "Pending",
                value: statValue(pendingHours.toFixed(1)),
                helper: "Unverified hours",
              },
            ]}
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground" role="status">
              {loading
                ? "Loading activity…"
                : `Dates shown in ${dateRangeParam?.timeZone || "local time"}.`}
            </p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["project-summary", "Export project CSV"],
                  ["monthly-summary", "Export monthly CSV"],
                ] as const
              ).map(([kind, label]) => (
                <Button
                  key={kind}
                  variant="outline"
                  size="sm"
                  onClick={() => downloadSummary(kind)}
                  disabled={!!exporting || !reportData || loading}
                >
                  <Download aria-hidden="true" />
                  {exporting === kind ? "Exporting…" : label}
                </Button>
              ))}
            </div>
          </div>
          <ReportsCharts reportData={reportData} loading={loading} />

          <ReportsTopProjects
            projects={reportData?.projects ?? []}
            loading={loading}
          />
        </>
      )}
    </div>
  );
}
