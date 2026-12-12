"use server";

import {
  exportOrganizationReport as exportOrganizationReportInternal,
  getOrganizationReportData as getOrganizationReportDataInternal,
} from "@/lib/organization/report-service";
import type {
  OrganizationReportData,
  ReportDateRange,
  ReportType,
} from "@/lib/organization/report-service";

export type {
  OrganizationReportData,
  ReportDateRange,
  ReportType,
} from "@/lib/organization/report-service";

export async function getOrganizationReportData(
  organizationId: string,
  dateRange?: ReportDateRange,
): Promise<{ data?: OrganizationReportData; error?: string }> {
  return getOrganizationReportDataInternal(organizationId, dateRange);
}

export async function exportOrganizationReport(
  organizationId: string,
  reportType: ReportType,
  dateRange?: ReportDateRange,
): Promise<{ csvData?: string; error?: string; filename?: string }> {
  return exportOrganizationReportInternal(
    organizationId,
    reportType,
    dateRange,
  );
}

export type ActivityReport = Pick<
  OrganizationReportData,
  "metrics" | "monthlyHours" | "projects"
>;

export async function getOrganizationActivityReport(
  organizationId: string,
  dateRange?: ReportDateRange,
): Promise<{ data?: ActivityReport; error?: string }> {
  const { data, error } = await getOrganizationReportDataInternal(
    organizationId,
    dateRange,
  );
  if (!data || error)
    return { error: error || "Could not load activity report." };
  return {
    data: {
      metrics: data.metrics,
      monthlyHours: data.monthlyHours,
      projects: data.projects
        .filter((project) => project.totalHours > 0)
        .sort(
          (a, b) =>
            b.totalHours - a.totalHours || a.title.localeCompare(b.title),
        )
        .slice(0, 3),
    },
  };
}
