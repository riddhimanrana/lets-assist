import "server-only";
import { format, subMonths } from "date-fns";
import { tz } from "@date-fns/tz";
import { certificateExportType } from "@/lib/certificates/csv";
import { certificateHours } from "@/lib/projects/certificate-duration";
import { safeConsole } from "@/lib/safe-console";
import { createClient } from "@/lib/supabase/server";
import { withRetryableSupabaseQuery } from "@/lib/supabase/retry-query";
import type { AuthUser } from "@/lib/supabase/types";
import type { Project } from "@/types";
import {
  getMultiDaySlotByScheduleId,
  getSlotDetails,
  parseScheduleDateTime,
} from "@/utils/project";
import { dashboardOrganizationLogos } from "./dashboard-identity";
import { readGoals } from "./goal-progress";

type Client = Awaited<ReturnType<typeof createClient>>;

// A second page is uncommon, but the Data API's default row ceiling must not
// silently cap lifetime hours or exports. Read in primary key order, then sort
// for display. Stop at the initial count even if the account keeps growing.
type Page<T> = {
  data: T[] | null;
  count: number | null;
  error: { code?: string; message?: string } | null;
};
async function readOwnedRows<T extends { id: string }>(
  read: (after: string | null) => PromiseLike<Page<T>>,
): Promise<T[] | null> {
  const rows: T[] = [];
  let total: number | null = null;
  let after: string | null = null;
  do {
    const result = await withRetryableSupabaseQuery(() => read(after));
    const batch = result.data;
    if (result.error || !batch) return null;
    total ??= result.count;
    if (total === null || (batch.length === 0 && rows.length < total))
      return null;
    for (const row of batch) {
      if (!row.id || (after !== null && row.id <= after)) return null;
      after = row.id;
      rows.push(row);
    }
  } while (rows.length < total);
  return rows.length === total ? rows : null;
}

const certificateColumns = `
  id, project_title, creator_name, is_certified, type, event_start, event_end,
  event_timezone, credited_minutes, volunteer_email, organization_name,
  project_id, issued_at, volunteer_name, project_location, check_in_method,
  projects!certificates_project_id_fkey(
    project_timezone,organizations!projects_organization_id_fkey(id,name,logo_url)
  )
`;
type Certificate = {
  id: string;
  project_title: string;
  creator_name: string | null;
  is_certified: boolean;
  type: string | null;
  event_start: string;
  event_end: string;
  event_timezone: string | null;
  credited_minutes: number | null;
  volunteer_email: string | null;
  organization_name: string | null;
  project_id: string | null;
  issued_at: string;
  volunteer_name: string | null;
  project_location: string | null;
  check_in_method: string | null;
  projects: {
    project_timezone: string | null;
    organizations: { id: string; name: string; logo_url: string | null } | null;
  } | null;
};

type SignupProject = Pick<
  Project,
  | "id"
  | "title"
  | "schedule"
  | "event_type"
  | "cover_image_url"
  | "project_timezone"
  | "status"
>;
type Signup = {
  id: string;
  schedule_id: string | null;
  status: "approved" | "pending";
  projects: SignupProject | SignupProject[] | null;
};
function loadCertificates(db: Client, userId: string) {
  return readOwnedRows<Certificate>((after) => {
    const query = db
      .from("certificates")
      .select(certificateColumns, after ? {} : { count: "exact" })
      .eq("user_id", userId)
      .order("id")
      .limit(500);
    return (after ? query.gt("id", after) : query).returns<Certificate[]>();
  });
}

function loadSignups(db: Client, userId: string) {
  return readOwnedRows<Signup>((after) => {
    const query = db
      .from("project_signups")
      .select(
        `id, schedule_id, status,
        projects!project_signups_project_id_fkey(id,title,cover_image_url,schedule,event_type,project_timezone,status)`,
        after ? {} : { count: "exact" },
      )
      .eq("user_id", userId)
      .in("status", ["approved", "pending"])
      .order("id")
      .limit(500);
    return (after ? query.gt("id", after) : query).returns<Signup[]>();
  });
}

function legacyHours(row: Certificate) {
  const elapsed = Date.parse(row.event_end) - Date.parse(row.event_start);
  // Preserve the dashboard's historical tenth-hour rounding for legacy rows.
  return Number.isFinite(elapsed) && elapsed > 0
    ? Math.round(Math.floor(elapsed / 60_000) / 6) / 10
    : 0;
}

function summarizeCertificates(certificates: Certificate[], now: Date) {
  const logos = dashboardOrganizationLogos(certificates);
  const organizations = new Map<
    string,
    { name: string; hours: number; projects: number; logoUrl: string | null }
  >();
  const projects = new Set<string>();
  const months = new Map<string, number>();
  let selfReportedHours = 0;
  let totalHours = 0;

  certificates.sort(
    (a, b) => Date.parse(b.issued_at) - Date.parse(a.issued_at),
  );
  const uiCertificates = certificates.map((row) => {
    const hours = certificateHours(row, () => legacyHours(row));
    const type = certificateExportType(row.type);
    if (type === "self-reported") {
      selfReportedHours += hours;
    } else {
      totalHours += hours;
      if (row.project_id) projects.add(row.project_id);
      const name = row.organization_name;
      if (name) {
        const summary = organizations.get(name) ?? {
          name,
          hours: 0,
          projects: 0,
          logoUrl: logos.get(name) ?? null,
        };
        summary.hours += hours;
        summary.projects++;
        organizations.set(name, summary);
      }
      const issued = new Date(row.issued_at);
      if (Number.isFinite(issued.getTime())) {
        const month = format(issued, "yyyy-MM");
        months.set(month, (months.get(month) ?? 0) + hours);
      }
    }
    // Only the hours and export fields cross the client boundary. Never spread
    // the underlying record, even if a future server query adds more columns.
    return {
      id: row.id,
      type,
      hours,
      project_title: row.project_title,
      project_id: row.project_id,
      creator_name: row.creator_name,
      is_certified: row.is_certified,
      event_start: row.event_start,
      event_end: row.event_end,
      event_timezone: row.event_timezone,
      credited_minutes: row.credited_minutes,
      volunteer_name: row.volunteer_name,
      volunteer_email: row.volunteer_email,
      organization_name: row.organization_name,
      issued_at: row.issued_at,
      project_location: row.project_location,
      check_in_method: row.check_in_method,
      projects: row.projects
        ? { project_timezone: row.projects.project_timezone ?? undefined }
        : undefined,
    };
  });
  const recentActivity = Array.from({ length: 6 }, (_, index) => {
    const date = subMonths(now, 5 - index);
    return {
      month: format(date, "MMM"),
      hours: months.get(format(date, "yyyy-MM")) ?? 0,
    };
  });
  return {
    selfReportedHours,
    uiCertificates,
    statistics: {
      totalHours,
      totalProjects: projects.size,
      recentActivity,
      organizations: [...organizations.values()],
    },
  };
}

function upcoming(signups: Signup[], now: Date) {
  return signups
    .flatMap((signup) => {
      const project = Array.isArray(signup.projects)
        ? signup.projects[0]
        : signup.projects;
      const scheduleId = signup.schedule_id;
      if (!project?.schedule || !scheduleId || project.status === "cancelled")
        return [];
      const multi =
        project.event_type === "multiDay"
          ? getMultiDaySlotByScheduleId(project, scheduleId)
          : null;
      const details =
        project.event_type === "multiDay"
          ? multi?.slot
          : getSlotDetails(project, scheduleId);
      const date =
        multi?.day.date ??
        (project.event_type === "oneTime"
          ? project.schedule.oneTime?.date
          : project.schedule.sameDayMultiArea?.date);
      if (!date || !details?.startTime) return [];
      const zone = project.project_timezone || "America/Los_Angeles";
      const start = parseScheduleDateTime(date, details.startTime, zone);
      if (!start || start <= now) return [];

      let name =
        "name" in details && typeof details.name === "string"
          ? details.name
          : "";
      if (!name && project.event_type === "oneTime") name = "Main Event";
      if (!name) {
        const end =
          details.endTime && parseScheduleDateTime(date, details.endTime, zone);
        const clock = (instant: Date) =>
          format(instant, "h:mm a", { in: tz(zone) });
        const day = format(start, "MMM d, yyyy", { in: tz(zone) });
        name =
          day + " (" + clock(start) + (end ? " - " + clock(end) : "") + ")";
      }
      return [
        {
          signupId: signup.id,
          projectId: project.id,
          projectTitle: project.title,
          projectImage: project.cover_image_url ?? null,
          scheduleId,
          sessionDisplayName: name,
          sessionStartTime: start,
          status: signup.status,
          project_timezone: zone,
        },
      ];
    })
    .sort(
      (a, b) => a.sessionStartTime.getTime() - b.sessionStartTime.getTime(),
    );
}

export async function loadVolunteerDashboardData(user: AuthUser) {
  const db = await createClient();
  const [profile, certificates, signups] = await Promise.all([
    withRetryableSupabaseQuery(() =>
      db
        .from("profiles")
        .select("full_name,avatar_url,volunteer_goals")
        .eq("id", user.id)
        .maybeSingle(),
    ),
    loadCertificates(db, user.id),
    loadSignups(db, user.id),
  ]);
  if (!certificates) {
    // Never label missing data as zero hours or allow a partial export.
    throw new Error(
      "Could not load the complete volunteer certificate history.",
    );
  }
  if (profile.error)
    safeConsole.error("Error fetching profile:", profile.error);
  if (!signups) safeConsole.warn("Upcoming volunteer sessions unavailable.");
  const identity = profile.error ? null : profile.data;
  const now = new Date();
  return {
    ...summarizeCertificates(certificates, now),
    profileIdentity: {
      name:
        typeof identity?.full_name === "string"
          ? identity.full_name
          : typeof user.user_metadata?.full_name === "string"
            ? user.user_metadata.full_name
            : "Volunteer",
      avatarUrl:
        typeof identity?.avatar_url === "string" ? identity.avatar_url : null,
    },
    goals: identity ? readGoals(identity.volunteer_goals) : undefined,
    upcomingSessions: upcoming(signups ?? [], now),
    sessionsUnavailable: !signups,
    user: { id: user.id, email: user.email },
  };
}

export type VolunteerDashboardData = Awaited<
  ReturnType<typeof loadVolunteerDashboardData>
>;
export type DashboardCertificate =
  VolunteerDashboardData["uiCertificates"][number];
