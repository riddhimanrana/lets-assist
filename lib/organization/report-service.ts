import { certificateExportType } from "@/lib/certificates/csv";
import { PUBLISHED_WORKFLOW_FILTER } from "@/lib/projects/published-workflow-filter";
import { certificateHours } from "@/lib/projects/certificate-duration";
import { inspectAttendanceIntervals } from "@/lib/projects/paper-signup/intervals";
import { readAllExportPages } from "@/lib/projects/attendance-export-pagination";
import "server-only";
import { safeConsole } from "@/lib/safe-console";

import { escapeCsvCell } from "@/lib/organization/report-output-safety";
import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { getAdminClient } from "@/lib/supabase/admin";
import { differenceInMinutes, format } from "date-fns";

import {
  buildReportRows,
  buildReportSheetRows,
  type ReportSheetCell,
} from "@/lib/organization/report/rows";
import type {
  CertificateRow,
  MonthlyHours,
  OrganizationReportData,
  ProjectRow,
  ProjectSummary,
  ReportDateRange,
  ReportMetrics,
  ReportType,
  SignupRow,
  VolunteerSummary,
} from "@/lib/organization/report/types";
import {
  chunkReportSourceIds,
  createReportSourceBudget,
  readReportSourcePages,
  REPORT_SOURCE_MAX_INTERVALS,
  REPORT_SOURCE_MAX_PROJECTS,
  REPORT_SOURCE_MAX_RECORDS,
  ReportSourceError,
  type ReportSourcePage,
} from "@/lib/organization/report/source-pages";
import {
  buildMonthlyHoursSeed,
  buildReportFilename,
  fillMonthlyHoursGaps,
  reportCalendarDate,
  resolveReportWindow,
} from "@/lib/organization/report/window";

export type {
  OrganizationReportData,
  ReportDateRange,
  ReportType,
} from "@/lib/organization/report/types";
export type { ReportSheetCell } from "@/lib/organization/report/rows";

const roundHours = (hours: number) => Math.round(hours * 10) / 10;
const calculateHours = (start?: string | null, end?: string | null): number => {
  if (!start || !end) return 0;
  try {
    const minutes = differenceInMinutes(new Date(end), new Date(start));
    if (minutes <= 0) return 0;
    return roundHours(minutes / 60);
  } catch {
    return 0;
  }
};

/** Names an oversized source. Every other failure keeps its own message. */
const reportSourceFailure = (error: unknown, fallback: string) =>
  error instanceof ReportSourceError && error.reason === "too_large"
    ? "This organization has more records than one report can load."
    : fallback;

async function buildReportDataForOrg(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  dateRange?: ReportDateRange,
): Promise<{ data?: OrganizationReportData; error?: string }> {
  try {
    const reportWindow = resolveReportWindow(dateRange);

    // Every source below is read whole, in primary-key pages, or the report
    // fails. The API caps one response at 1,000 rows, so a single unpaged
    // read would silently drop the rest of a large organization.
    let projectList: ProjectRow[];
    try {
      projectList = await readReportSourcePages<ProjectRow>((after, limit) => {
        let query = supabase
          .from("projects")
          .select(
            "id, title, status, workflow_status, created_at",
            after === null ? { count: "exact" } : undefined,
          )
          .eq("organization_id", organizationId)
          .order("id", { ascending: true })
          .limit(limit);
        if (after !== null) query = query.gt("id", after);
        return query as unknown as PromiseLike<ReportSourcePage<ProjectRow>>;
      }, createReportSourceBudget(REPORT_SOURCE_MAX_PROJECTS));
    } catch (error) {
      return { error: reportSourceFailure(error, "Failed to load projects") };
    }

    const projectById = new Map(
      projectList.map((project) => [project.id, project]),
    );
    const projectIds = projectList.map((project) => project.id);
    if (projectIds.length === 0) {
      return {
        data: {
          metrics: {
            totalVolunteers: 0,
            registeredVolunteers: 0,
            anonymousVolunteers: 0,
            verifiedHours: 0,
            pendingHours: 0,
            totalHours: 0,
            totalProjects: 0,
          },
          volunteers: [],
          monthlyHours: buildMonthlyHoursSeed(
            reportWindow.monthStart,
            reportWindow.monthEnd,
          ),
          projects: [],
          updatedAt: new Date().toISOString(),
        },
      };
    }

    const { from: windowFrom, to: windowTo } = reportWindow.queryRange;
    // Each request names at most 200 projects, and certificates and attended
    // signups share one bound on how many records a report may load.
    const projectChunks = chunkReportSourceIds(projectIds);
    const recordBudget = createReportSourceBudget(REPORT_SOURCE_MAX_RECORDS);

    const certificates: CertificateRow[] = [];
    try {
      for (const chunk of projectChunks) {
        const rows = await readReportSourcePages<CertificateRow>(
          (after, limit) => {
            let query = supabase
              .from("certificates")
              .select(
                "id, user_id, volunteer_name, volunteer_email, is_certified, type, issued_at, project_id, project_title, event_start, event_end, credited_minutes, signup_id",
                after === null ? { count: "exact" } : undefined,
              )
              .in("project_id", chunk)
              .gte("issued_at", windowFrom)
              .lte("issued_at", windowTo)
              .order("id", { ascending: true })
              .limit(limit);
            if (after !== null) query = query.gt("id", after);
            return query as unknown as PromiseLike<
              ReportSourcePage<CertificateRow>
            >;
          },
          recordBudget,
        );
        for (const row of rows) certificates.push(row);
      }
    } catch (error) {
      safeConsole.error("Failed to fetch certificates:", error);
      return {
        error: reportSourceFailure(error, "Failed to load certificate hours"),
      };
    }

    const signups: SignupRow[] = [];
    try {
      for (const chunk of projectChunks) {
        const rows = await readReportSourcePages<SignupRow>((after, limit) => {
          let query = supabase
            .from("project_signups")
            .select(
              `id, status, user_id, anonymous_id, check_in_time, check_out_time, project_id, schedule_id,
        profiles:profiles!project_signups_user_id_fkey_profiles(id, full_name, email),
        anonymous_signup:anonymous_signups!project_signups_anonymous_id_fkey(id, name, email),
        awards:certificates!certificates_signup_id_fkey(project_id,signup_id,type)`,
              after === null ? { count: "exact" } : undefined,
            )
            .in("project_id", chunk)
            .not("check_in_time", "is", null)
            .not("check_out_time", "is", null)
            .gte("check_in_time", windowFrom)
            .lte("check_in_time", windowTo)
            .order("id", { ascending: true })
            .limit(limit);
          if (after !== null) query = query.gt("id", after);
          return query as unknown as PromiseLike<ReportSourcePage<SignupRow>>;
        }, recordBudget);
        for (const row of rows) signups.push(row);
      }
    } catch (error) {
      safeConsole.error("Failed to fetch attendance:", error);
      return {
        error: reportSourceFailure(error, "Failed to load attendance hours"),
      };
    }

    // A September visit certified in October belongs to the October award
    // totals. Restricting both reads to September would also count the same
    // visit as unpublished. The signup embed sees awards across the window.
    const certificateSignups = new Set(
      certificates.flatMap((cert) =>
        cert.signup_id && cert.project_id
          ? [`${cert.project_id}:${cert.signup_id}`]
          : [],
      ),
    );
    const attendanceWithoutCertificates = signups.filter(
      (signup) =>
        signup.status !== "rejected" &&
        signup.status !== "cancelled" &&
        !certificateSignups.has(`${signup.project_id}:${signup.id}`) &&
        !signup.awards?.some(
          (award) =>
            award.signup_id === signup.id &&
            award.project_id === signup.project_id &&
            certificateExportType(award.type) === "platform",
        ),
    );

    if (attendanceWithoutCertificates.length) {
      const admin = getAdminClient();
      const intervalBudget = createReportSourceBudget(
        REPORT_SOURCE_MAX_INTERVALS,
      );
      const intervalsBySignup = new Map<
        string,
        NonNullable<SignupRow["project_attendance_intervals"]>
      >();
      for (const signupChunk of chunkReportSourceIds(
        attendanceWithoutCertificates,
      )) {
        const signupIds = signupChunk.map((signup) => signup.id);
        // Only the projects these signups belong to, each of which was read
        // for this organization above. That keeps the request small too.
        const signupProjectIds = Array.from(
          new Set(
            signupChunk
              .map((signup) => signup.project_id)
              .filter((id): id is string => !!id),
          ),
        );
        const intervals = await readAllExportPages<{
          id: string;
          signup_id: string;
          check_in_time: string;
          check_out_time: string | null;
        }>(async (after, limit) => {
          let query = admin
            .from("project_attendance_intervals")
            .select("id, signup_id, check_in_time, check_out_time")
            .in("project_id", signupProjectIds)
            .in("signup_id", signupIds)
            .order("id")
            .limit(limit);
          if (after) query = query.gt("id", after);
          return await query;
        }, signupIds.length * 50);
        intervalBudget.reserve(intervals.length);
        for (const interval of intervals) {
          const existing = intervalsBySignup.get(interval.signup_id) ?? [];
          existing.push(interval);
          intervalsBySignup.set(interval.signup_id, existing);
        }
      }
      for (const signup of attendanceWithoutCertificates) {
        signup.project_attendance_intervals =
          intervalsBySignup.get(signup.id) ?? [];
      }
    }

    const volunteerMap = new Map<string, VolunteerSummary>();
    const monthlyMap = new Map<string, MonthlyHours>();
    const projectMap = new Map<string, ProjectSummary>();
    const projectVolunteerMap = new Map<string, Set<string>>();

    buildMonthlyHoursSeed(
      reportWindow.monthStart,
      reportWindow.monthEnd,
    ).forEach((monthRow) => {
      monthlyMap.set(monthRow.sortKey, monthRow);
    });

    projectList.forEach((project) => {
      projectMap.set(project.id, {
        id: project.id,
        title: project.title,
        status: project.status,
        verifiedHours: 0,
        pendingHours: 0,
        totalHours: 0,
        volunteerCount: 0,
      });
    });

    const ensureMonthlyRow = (dateValue?: string | null) => {
      if (!dateValue) return null;
      const date = reportCalendarDate(dateValue, dateRange?.timeZone);
      if (Number.isNaN(date.getTime())) return null;
      const sortKey = format(date, "yyyy-MM");
      if (!monthlyMap.has(sortKey)) {
        monthlyMap.set(sortKey, {
          month: format(date, "MMM yyyy"),
          sortKey,
          verified: 0,
          pending: 0,
          total: 0,
        });
      }
      return monthlyMap.get(sortKey) || null;
    };

    const ensureVolunteer = (
      key: string,
      data: Partial<VolunteerSummary>,
    ): VolunteerSummary => {
      if (!volunteerMap.has(key)) {
        volunteerMap.set(key, {
          key,
          userId: data.userId || null,
          name: data.name || "Unknown",
          email: data.email || null,
          source: data.source || "registered",
          totalHours: 0,
          verifiedHours: 0,
          pendingHours: 0,
          eventsAttended: 0,
          lastActivity: undefined,
        });
      }
      return volunteerMap.get(key)!;
    };

    const trackProjectVolunteer = (projectId: string, volunteerKey: string) => {
      if (!projectVolunteerMap.has(projectId)) {
        projectVolunteerMap.set(projectId, new Set());
      }
      projectVolunteerMap.get(projectId)!.add(volunteerKey);
    };

    for (const cert of certificates) {
      const hours = certificateHours(cert, () =>
        roundHours(calculateHours(cert.event_start, cert.event_end)),
      );

      const volunteerKey = cert.user_id
        ? `user:${cert.user_id}`
        : `anon:${cert.volunteer_email || cert.id}`;

      const volunteer = ensureVolunteer(volunteerKey, {
        userId: cert.user_id,
        name: cert.volunteer_name || "Unknown",
        email: cert.volunteer_email || null,
        source: cert.user_id ? "registered" : "anonymous",
      });

      const isVerifiedCertificate =
        certificateExportType(cert.type) === "platform" &&
        !!cert.project_id &&
        projectById.has(cert.project_id);

      volunteer.totalHours += hours;
      if (isVerifiedCertificate) {
        volunteer.verifiedHours += hours;
      } else {
        volunteer.pendingHours += hours;
      }
      volunteer.eventsAttended += 1;
      if (!volunteer.lastActivity || cert.issued_at > volunteer.lastActivity) {
        volunteer.lastActivity = cert.issued_at;
      }

      const monthRow = ensureMonthlyRow(cert.issued_at);
      if (monthRow) {
        if (isVerifiedCertificate) {
          monthRow.verified += hours;
        } else {
          monthRow.pending += hours;
        }
      }

      if (cert.project_id && projectMap.has(cert.project_id)) {
        const project = projectMap.get(cert.project_id)!;
        if (isVerifiedCertificate) {
          project.verifiedHours += hours;
        } else {
          project.pendingHours += hours;
        }
        project.totalHours += hours;
        trackProjectVolunteer(cert.project_id, volunteerKey);
      }
    }

    for (const signup of attendanceWithoutCertificates) {
      const reviewed = signup.project_attendance_intervals;
      const hours = reviewed?.length
        ? (inspectAttendanceIntervals(
            reviewed.map((interval) => ({
              checkIn: interval.check_in_time,
              checkOut: interval.check_out_time,
            })),
          ).minutes ?? 0) / 60
        : calculateHours(signup.check_in_time, signup.check_out_time);
      if (hours <= 0) continue;

      const projectForSignup = signup.project_id
        ? projectById.get(signup.project_id)
        : null;
      const isProjectCompleted = projectForSignup?.status === "completed";
      if (!isProjectCompleted) {
        continue;
      }

      const profile = Array.isArray(signup.profiles)
        ? signup.profiles[0]
        : signup.profiles;
      const anonymous = Array.isArray(signup.anonymous_signup)
        ? signup.anonymous_signup[0]
        : signup.anonymous_signup;

      const volunteerKey = signup.user_id
        ? `user:${signup.user_id}`
        : `anon:${signup.anonymous_id || signup.id}`;

      const volunteer = ensureVolunteer(volunteerKey, {
        userId: signup.user_id,
        name: profile?.full_name || anonymous?.name || "Anonymous",
        email: profile?.email || anonymous?.email || null,
        source: signup.user_id ? "registered" : "anonymous",
      });

      volunteer.totalHours += hours;
      volunteer.pendingHours += hours;
      volunteer.attendanceHours = (volunteer.attendanceHours ?? 0) + hours;
      volunteer.eventsAttended += 1;
      if (
        signup.check_out_time &&
        (!volunteer.lastActivity ||
          signup.check_out_time > volunteer.lastActivity)
      ) {
        volunteer.lastActivity = signup.check_out_time;
      }

      const monthRow = ensureMonthlyRow(signup.check_in_time);
      if (monthRow) {
        monthRow.pending += hours;
        monthRow.attendance = (monthRow.attendance ?? 0) + hours;
      }

      if (signup.project_id && projectMap.has(signup.project_id)) {
        const project = projectMap.get(signup.project_id)!;
        project.pendingHours += hours;
        project.attendanceHours = (project.attendanceHours ?? 0) + hours;
        project.totalHours += hours;
        trackProjectVolunteer(signup.project_id, volunteerKey);
      }
    }

    if (dateRange?.openStart) {
      fillMonthlyHoursGaps(monthlyMap, reportWindow.monthEnd);
    }

    const rawVolunteers = Array.from(volunteerMap.values());
    const volunteers = rawVolunteers
      .map((volunteer) => ({
        ...volunteer,
        totalHours: roundHours(volunteer.totalHours),
        verifiedHours: roundHours(volunteer.verifiedHours),
        pendingHours: roundHours(volunteer.pendingHours),
      }))
      .sort((a, b) => b.totalHours - a.totalHours);

    const monthlyHours = Array.from(monthlyMap.values())
      .map((row) => ({
        ...row,
        verified: roundHours(row.verified),
        pending: roundHours(row.pending),
        total: roundHours(row.verified + row.pending),
      }))
      .sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1));

    const projectsSummary = Array.from(projectMap.values()).map((project) => ({
      ...project,
      verifiedHours: roundHours(project.verifiedHours),
      pendingHours: roundHours(project.pendingHours),
      totalHours: roundHours(project.totalHours),
      volunteerCount: projectVolunteerMap.get(project.id)?.size || 0,
    }));

    const verifiedHours = rawVolunteers.reduce(
      (sum, v) => sum + v.verifiedHours,
      0,
    );
    const pendingHours = rawVolunteers.reduce(
      (sum, v) => sum + v.pendingHours,
      0,
    );

    const metrics: ReportMetrics = {
      totalVolunteers: volunteers.length,
      registeredVolunteers: volunteers.filter((v) => v.source === "registered")
        .length,
      anonymousVolunteers: volunteers.filter((v) => v.source === "anonymous")
        .length,
      verifiedHours: roundHours(verifiedHours),
      pendingHours: roundHours(pendingHours),
      totalHours: roundHours(
        rawVolunteers.reduce((sum, volunteer) => sum + volunteer.totalHours, 0),
      ),
      totalProjects: projectList.length,
    };

    return {
      data: {
        metrics,
        volunteers,
        monthlyHours,
        projects: projectsSummary,
        updatedAt: new Date().toISOString(),
      },
    };
  } catch (error) {
    safeConsole.error("Error generating report data:", error);
    return {
      error: reportSourceFailure(error, "Failed to generate report data"),
    };
  }
}

export async function getOrganizationReportData(
  organizationId: string,
  dateRange?: ReportDateRange,
): Promise<{ data?: OrganizationReportData; error?: string }> {
  const supabase = await createClient();

  try {
    const { user: authData } = await getAuthUser({
      sensitive: true,
      checkMfa: true,
    });
    if (!authData) {
      return { error: "Authentication required" };
    }

    const canViewReport = async () => {
      const { data: membership, error } = await supabase
        .from("organization_members")
        .select("role,status")
        .eq("organization_id", organizationId)
        .eq("user_id", authData.id)
        .single();
      return (
        !error &&
        membership?.status === "active" &&
        (membership.role === "admin" || membership.role === "staff")
      );
    };
    if (!(await canViewReport())) return { error: "Permission denied" };

    const result = await buildReportDataForOrg(
      supabase,
      organizationId,
      dateRange,
    );
    if (!result.data) return result;
    const { user: currentUser } = await getAuthUser({
      sensitive: true,
      checkMfa: true,
    });
    if (currentUser?.id !== authData.id)
      return { error: "Authentication required" };
    if (!(await canViewReport())) return { error: "Permission denied" };
    return result;
  } catch (error) {
    safeConsole.error("Error generating report data:", error);
    return { error: "Failed to generate report data" };
  }
}

export async function getOrganizationReportDataForSync(
  organizationId: string,
  dateRange?: ReportDateRange,
): Promise<{ data?: OrganizationReportData; error?: string }> {
  const supabase = getAdminClient();
  return buildReportDataForOrg(supabase, organizationId, dateRange);
}

export async function getPublicOrganizationReportSummary(
  organizationId: string,
): Promise<{ totalHours: number } | null> {
  // The public card never needs a person's name, contact information, an
  // attendance record, or a nonpublic project's contribution to the total.
  type Award = Pick<
    CertificateRow,
    "id" | "type" | "event_start" | "event_end" | "credited_minutes"
  > & {
    projects: {
      organization_id: string;
      visibility: string;
      workflow_status: string | null;
      cancelled_at: string | null;
      status: string;
    };
  };
  try {
    const client = getAdminClient();
    const { from } = resolveReportWindow({ timeZone: "UTC" }).queryRange;
    const now = new Date().toISOString();
    const awards = await readReportSourcePages<Award>((after, limit) => {
      const query = client
        .from("certificates")
        .select(
          "id,type,event_start,event_end,credited_minutes,projects!certificates_project_id_fkey!inner(organization_id,visibility,workflow_status,cancelled_at,status)",
          after ? undefined : { count: "exact" },
        )
        .eq("projects.organization_id", organizationId)
        .eq("projects.visibility", "public")
        .is("projects.cancelled_at", null)
        .neq("projects.status", "cancelled")
        .or(PUBLISHED_WORKFLOW_FILTER, { referencedTable: "projects" })
        .or("type.eq.verified,type.eq.platform,type.is.null")
        .gte("issued_at", from)
        .lte("issued_at", now)
        .lte("event_end", now)
        .order("id")
        .limit(limit);
      if (after) query.gt("id", after);
      return query as unknown as PromiseLike<ReportSourcePage<Award>>;
    }, createReportSourceBudget(REPORT_SOURCE_MAX_RECORDS));
    let total = 0;
    for (const award of awards) {
      const project = award.projects;
      if (
        project?.organization_id !== organizationId ||
        project.visibility !== "public" ||
        (project.workflow_status !== null &&
          project.workflow_status !== "published") ||
        project.cancelled_at !== null ||
        project.status === "cancelled" ||
        !(
          award.type === null ||
          award.type === "platform" ||
          award.type === "verified"
        )
      )
        return null;
      total += certificateHours(award, () =>
        calculateHours(award.event_start, award.event_end),
      );
    }
    return { totalHours: roundHours(total) };
  } catch {
    return null;
  }
}

export async function buildOrganizationReportRows(
  organizationId: string,
  reportType: ReportType,
  dateRange?: ReportDateRange,
): Promise<{ rows?: string[][]; error?: string }> {
  const report = await getOrganizationReportData(organizationId, dateRange);
  if (!report.data || report.error) {
    return { error: report.error || "Report unavailable" };
  }
  return { rows: buildReportRows(report.data, reportType) };
}

/**
 * Builds the rows a spreadsheet sync writes. `buildRows` lets the caller apply
 * a saved layout to the same report data. The default is the standard layout.
 */
export async function buildOrganizationReportRowsForSync(
  organizationId: string,
  reportType: ReportType,
  dateRange?: ReportDateRange,
  buildRows: (report: OrganizationReportData) => ReportSheetCell[][] = (
    report,
  ) => buildReportSheetRows(report, reportType),
): Promise<{ rows?: ReportSheetCell[][]; error?: string }> {
  const report = await getOrganizationReportDataForSync(
    organizationId,
    dateRange,
  );
  if (!report.data || report.error) {
    return { error: report.error || "Report unavailable" };
  }
  return { rows: buildRows(report.data) };
}

export async function exportOrganizationReport(
  organizationId: string,
  reportType: ReportType,
  dateRange?: ReportDateRange,
): Promise<{ csvData?: string; error?: string; filename?: string }> {
  const { rows, error } = await buildOrganizationReportRows(
    organizationId,
    reportType,
    dateRange,
  );

  if (error || !rows) {
    return { error: error || "Unable to build report" };
  }

  const csvRows = rows.map((row) => row.map(escapeCsvCell).join(","));
  return {
    csvData: csvRows.join("\n"),
    filename: buildReportFilename(reportType, dateRange),
  };
}
