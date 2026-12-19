import "server-only";
import { format, subMonths } from "date-fns";
import { tz } from "@date-fns/tz";
import { certificateKind } from "@/lib/certificates/kind";
import {
  certificateHours,
  legacyCertificateExportHours,
} from "@/lib/projects/certificate-duration";
import { safeConsole } from "@/lib/safe-console";
import { readKeysetRows } from "@/lib/supabase/read-keyset";
import { createClient } from "@/lib/supabase/server";
import { withRetryableSupabaseQuery } from "@/lib/supabase/retry-query";
import type { AuthUser } from "@/lib/supabase/types";
import type { Project } from "@/types";
import { buildScheduleReadIndex } from "@/lib/projects/schedule-read-index";
import {
  projectShiftSchedule,
  formatShiftRange,
} from "@/lib/projects/project-shifts";
import { formatCertificateDate } from "@/lib/certificates/project-dates";
import { dashboardOrganizationLogos } from "./dashboard-identity";
import { goalSnapshot } from "./goal-snapshot";

type Client = Awaited<ReturnType<typeof createClient>>;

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
  | "location"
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
  return readKeysetRows<Certificate>((after) => {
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
  return readKeysetRows<Signup>((after) => {
    const query = db
      .from("project_signups")
      .select(
        `id, schedule_id, status,
        projects!project_signups_project_id_fkey(id,title,location,cover_image_url,schedule,event_type,project_timezone,status)`,
        after ? {} : { count: "exact" },
      )
      .eq("user_id", userId)
      .in("status", ["approved", "pending"])
      .order("id")
      .limit(500);
    return (after ? query.gt("id", after) : query).returns<Signup[]>();
  });
}

function summarizeCertificates(certificates: Certificate[], now: Date) {
  const logos = dashboardOrganizationLogos(certificates);
  const organizations = new Map<
    string,
    {
      name: string;
      hours: number;
      projects: Set<string>;
      logoUrl: string | null;
    }
  >();
  const projects = new Set<string>();
  const months = new Map<string, number>();
  let selfReportedHours = 0;
  let totalHours = 0;

  certificates.sort(
    (a, b) => Date.parse(b.issued_at) - Date.parse(a.issued_at),
  );
  const uiCertificates = certificates.map((row) => {
    const hours = certificateHours(row, () =>
      legacyCertificateExportHours(row),
    );
    const kind = certificateKind(row);
    const type =
      kind === "personal" || kind === "unknown"
        ? ("self-reported" as const)
        : ("platform" as const);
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
          projects: new Set<string>(),
          logoUrl: logos.get(name) ?? null,
        };
        summary.hours += hours;
        if (row.project_id) summary.projects.add(row.project_id);
        organizations.set(name, summary);
      }
      const serviceDate = formatCertificateDate(
        row.event_start,
        row.projects?.project_timezone || row.event_timezone,
      );
      if (serviceDate !== "Unknown Date") {
        const month = serviceDate.slice(0, 7);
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
      is_certified: kind === "certified",
      isUnrecognized: kind === "unknown",
      canDelete: kind === "personal" && row.is_certified === false,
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
      organizations: [...organizations.values()]
        .map(({ projects, ...item }) => ({ ...item, projects: projects.size }))
        .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name)),
    },
  };
}

function upcoming(signups: Signup[], now: Date) {
  function indexProject(project: SignupProject) {
    const schedule = projectShiftSchedule(project);
    return {
      ...schedule,
      aliases: schedule.windows.size ? buildScheduleReadIndex(project) : null,
    };
  }
  const schedules = new Map<string, ReturnType<typeof indexProject>>();

  return signups
    .flatMap((signup) => {
      const project = Array.isArray(signup.projects)
        ? signup.projects[0]
        : signup.projects;
      const scheduleId = signup.schedule_id;
      if (!project?.schedule || !scheduleId || project.status === "cancelled")
        return [];
      let index = schedules.get(project.id);
      if (!index) {
        index = indexProject(project);
        schedules.set(project.id, index);
      }
      const canonical = index.aliases?.get(scheduleId);
      if (!canonical) return [];
      const interval = index.windows.get(canonical);
      if (!interval || interval.end <= now) return [];
      const { start, end } = interval;
      const zone = index.timezone;
      const name =
        interval.name || format(start, "MMM d, yyyy", { in: tz(zone) });
      return [
        {
          signupId: signup.id,
          projectId: project.id,
          projectTitle: project.title,
          projectImage: project.cover_image_url ?? null,
          scheduleId: canonical,
          location: project.location,
          shiftName: interval.name,
          inProgress: start <= now,
          sessionEndTime: end.getTime(),
          timeLabel: formatShiftRange(start, end, zone),
          sessionDisplayName: name,
          sessionStartTime: start.getTime(),
          status: signup.status,
          project_timezone: zone,
        },
      ];
    })
    .sort((a, b) => a.sessionStartTime - b.sessionStartTime);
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
    goals: identity ? goalSnapshot(identity.volunteer_goals) : undefined,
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
