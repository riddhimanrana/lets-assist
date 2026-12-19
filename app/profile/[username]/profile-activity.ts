import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  chunkReportSourceIds,
  createReportSourceBudget,
  readReportSourcePages,
  REPORT_SOURCE_MAX_PROJECTS,
  REPORT_SOURCE_MAX_RECORDS,
  type ReportSourcePage,
} from "@/lib/organization/report/source-pages";
import { resolveOrganizationPluginExperiences } from "@/lib/plugins/resolve-org-plugins";
import { getProjectStatus, type ProjectTiming } from "@/utils/project";
import {
  matchVolunteerCertificate,
  volunteerAttendanceDuration,
  type VolunteerCertificate,
} from "@/lib/projects/volunteer-attendance-duration";
import { DEFAULT_PROJECT_TIMEZONE } from "@/lib/projects/schedule-time";
import { stripHtml } from "@/lib/utils";
import type {
  Organization,
  OrganizationMembership,
  ProfileProject,
} from "./profile-page-data";

type ProjectRow = ProjectTiming & {
  title: string;
  location: string;
  description: string;
  created_at: string;
  visibility: string;
  show_attendees_publicly: boolean | null;
};
type AttendanceRow = {
  id: string;
  status: string;
  project_id: string;
  schedule_id: string;
  check_in_time: string | null;
  check_out_time: string | null;
  certificates: (VolunteerCertificate & { user_id: string | null })[];
};

type Scope = { userId: string; owner: boolean };
const fields =
  "id,title,description,location,created_at,status,workflow_status,visibility,show_attendees_publicly,event_type,project_timezone,schedule";

function toCard(row: ProjectRow, now: Date): ProfileProject {
  return {
    id: row.id,
    title: row.title,
    location: row.location,
    description: stripHtml(row.description).slice(0, 320),
    created_at: row.created_at,
    status: getProjectStatus(row, now),
  };
}

type ActivityWithTime = ProfileProject & { attendedAt?: string };
function byNewest(a: ActivityWithTime, b: ActivityWithTime) {
  const order =
    Date.parse(b.attendedAt ?? b.created_at) -
    Date.parse(a.attendedAt ?? a.created_at);
  return order || a.id.localeCompare(b.id);
}

// Only the case where someone visits their own profile uses the wider projection.
// A viewer with access to a private profile still sees only public activity.
export async function readCreated(
  client: SupabaseClient,
  scope: Scope,
  now: Date,
) {
  const created = await readReportSourcePages<ProjectRow>((after, limit) => {
    const query = client
      .from("projects")
      .select(fields, after ? undefined : { count: "exact" })
      .eq("creator_id", scope.userId)
      .eq("workflow_status", "published");
    if (!scope.owner) query.eq("visibility", "public");
    if (after) query.gt("id", after);
    return query.order("id", { ascending: true }).limit(limit);
  }, createReportSourceBudget(REPORT_SOURCE_MAX_PROJECTS));
  return created.map((row) => toCard(row, now)).sort(byNewest);
}

function attendanceFor(
  project: ProjectRow,
  signup: AttendanceRow,
  userId: string,
  now: Date,
) {
  const certificates = signup.certificates.filter(
    (c) =>
      c.user_id === userId && matchVolunteerCertificate(project, signup, c),
  );
  // Never add two awards for a single shift, including pre-index legacy duplicates.
  const certificate =
    certificates.find((c) => c.type === "verified") ??
    (certificates.length === 1 ? certificates[0] : undefined);
  const duration = volunteerAttendanceDuration(signup, certificate);
  const start = Date.parse(signup.check_in_time ?? "");
  const end = Date.parse(signup.check_out_time ?? "");
  const checkedOut =
    Number.isFinite(start) && end > start && end <= now.getTime();
  const awarded =
    certificate &&
    duration.isValid &&
    duration.totalMinutes > 0 &&
    (!certificate.event_end ||
      Date.parse(certificate.event_end) <= now.getTime());
  if (!awarded && !checkedOut && signup.status !== "attended") return null;
  const attendedAt = awarded
    ? (certificate.event_end ?? certificate.event_start)
    : checkedOut
      ? signup.check_out_time
      : signup.check_in_time;
  if (attendedAt && !(Date.parse(attendedAt) <= now.getTime())) return null;
  return {
    attendedAt: attendedAt ?? undefined,
    minutes: awarded ? duration.totalMinutes : 0,
  };
}

function activityMonth(at: string, zone?: string | null) {
  const opts = { month: "long", year: "numeric" } as const;
  try {
    return new Date(at).toLocaleDateString("en-US", {
      ...opts,
      timeZone: zone ?? DEFAULT_PROJECT_TIMEZONE,
    });
  } catch {
    return new Date(at).toLocaleDateString("en-US", {
      ...opts,
      timeZone: DEFAULT_PROJECT_TIMEZONE,
    });
  }
}

export async function readAttendance(
  client: SupabaseClient,
  scope: Scope,
  now: Date,
) {
  // Signups are private. Never expose the raw rows, their times, or a certificate
  // for a different user, project or shift. The project read also goes through
  // the viewer's session to retain the normal project access boundary.
  const admin = getAdminClient();
  const records = await readReportSourcePages<AttendanceRow>((after, limit) => {
    const query = admin
      .from("project_signups")
      .select(
        "id,project_id,schedule_id,status,check_in_time,check_out_time,certificates!certificates_signup_id_fkey(id,user_id,signup_id,project_id,schedule_id,type,credited_minutes,event_start,event_end)",
        after ? undefined : { count: "exact" },
      )
      .eq("user_id", scope.userId)
      .in("status", ["approved", "attended"])
      .eq("certificates.user_id", scope.userId);
    if (after) query.gt("id", after);
    return query
      .order("id", { ascending: true })
      .limit(limit) as unknown as PromiseLike<ReportSourcePage<AttendanceRow>>;
  }, createReportSourceBudget(REPORT_SOURCE_MAX_RECORDS));
  const byProject = new Map<string, AttendanceRow[]>();
  for (const signup of records) {
    if (
      signup.status !== "attended" &&
      !signup.check_out_time &&
      !signup.certificates.length
    )
      continue;
    const rows = byProject.get(signup.project_id);
    if (rows) rows.push(signup);
    else byProject.set(signup.project_id, [signup]);
  }
  const budget = createReportSourceBudget(REPORT_SOURCE_MAX_PROJECTS);
  budget.reserve(byProject.size);
  const projects: ActivityWithTime[] = [];
  let minutes = 0;
  for (const ids of chunkReportSourceIds([...byProject.keys()])) {
    const query = client
      .from("projects")
      .select(fields, { count: "exact" })
      .in("id", ids)
      .eq("workflow_status", "published");
    if (!scope.owner)
      query.eq("visibility", "public").eq("show_attendees_publicly", true);
    const { data, count, error } = await query;
    if (error || !data || count !== data.length)
      throw new Error("Could not load attendance.");
    for (const raw of data) {
      const row: ProjectRow = raw;
      if (
        !scope.owner &&
        (row.visibility !== "public" || row.show_attendees_publicly !== true)
      )
        continue;
      const card: ActivityWithTime = toCard(row, now);
      if (card.status === "cancelled" || card.status === "upcoming") continue;
      let recorded = false;
      for (const signup of byProject.get(row.id) ?? []) {
        const attendance = attendanceFor(row, signup, scope.userId, now);
        if (!attendance) continue;
        recorded = true;
        minutes += attendance.minutes;
        card.minutes = (card.minutes ?? 0) + attendance.minutes;
        if (
          attendance.attendedAt &&
          (!card.attendedAt ||
            Date.parse(attendance.attendedAt) > Date.parse(card.attendedAt))
        )
          card.attendedAt = attendance.attendedAt;
      }
      if (card.attendedAt)
        card.attendedMonth = activityMonth(
          card.attendedAt,
          row.project_timezone,
        );
      if (recorded) projects.push(card);
    }
  }
  projects.sort(byNewest);
  // The month is enough context here. Exact volunteer times stay private.
  return {
    projects: projects.map(
      ({ attendedAt: _privateTime, ...project }) => project,
    ),
    minutes,
  };
}

export async function readMemberships(client: SupabaseClient, scope: Scope) {
  const memberships = await readReportSourcePages<{
    id: string;
    role: OrganizationMembership["role"];
    organization_id: string;
  }>((after, limit) => {
    const query = client
      .from(
        scope.owner
          ? "organization_members"
          : "organization_public_member_read_model",
      )
      .select("id,role,organization_id", after ? undefined : { count: "exact" })
      .eq("user_id", scope.userId);
    if (scope.owner) query.eq("status", "active");
    if (after) query.gt("id", after);
    return query.order("id", { ascending: true }).limit(limit);
  }, createReportSourceBudget(REPORT_SOURCE_MAX_PROJECTS));
  const organizationById = new Map<string, Organization>();
  for (const ids of chunkReportSourceIds(
    memberships.map((m) => m.organization_id),
  )) {
    const [organizations, plugins] = await Promise.all([
      client
        .from("organization_public_read_model")
        .select(
          "id,name,username,type,verified,logo_url,description,show_members_publicly,public_member_count",
          { count: "exact" },
        )
        .in("id", ids),
      scope.owner ? [] : resolveOrganizationPluginExperiences(ids, "throw"),
    ]);
    if (
      organizations.error ||
      !organizations.data ||
      organizations.count !== organizations.data.length
    )
      throw new Error("Could not load organizations.");
    const hidden = new Set(
      plugins
        .filter((p) => p.experience.profileMembership === "hidden")
        .map((p) => p.organizationId),
    );
    for (const org of organizations.data) {
      if (
        !scope.owner &&
        (org.show_members_publicly !== true || hidden.has(org.id))
      )
        continue;
      organizationById.set(org.id, org);
    }
  }
  return memberships
    .flatMap<OrganizationMembership>(({ role, organization_id }) => {
      const organization = organizationById.get(organization_id);
      if (!organization) return [];
      return [
        {
          role,
          organization,
          memberCount: organization.show_members_publicly
            ? (organization.public_member_count ?? null)
            : null,
        },
      ];
    })
    .sort((a, b) => a.organization.name.localeCompare(b.organization.name));
}
