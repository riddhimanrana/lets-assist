import "server-only";
import { getAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import {
  listAttendanceSessions,
  QR_EARLY_WINDOW_MS,
} from "@/lib/attendance/schedule";
import { formatShiftRange } from "@/lib/projects/project-shifts";
import { buildScheduleReadIndex } from "@/lib/projects/schedule-read-index";
import { DEFAULT_PROJECT_TIMEZONE } from "@/lib/projects/schedule-time";
import {
  ACTIVE_PROJECT_SIGNUP_STATUSES,
  isActiveProjectSignupStatus,
} from "@/lib/projects/availability";
import {
  createReportSourceBudget,
  readReportSourcePages,
  ReportSourceError,
  REPORT_SOURCE_PAGE_SIZE,
} from "@/lib/organization/report/source-pages";
import { authorizedProject, maxRosterSize } from "../roster-project";
import type { Attendance, AttendanceRoster } from "./attendance-format";
import { getProjectAttendanceAvailability } from "./attendance-availability";

type Project = NonNullable<Awaited<ReturnType<typeof authorizedProject>>>;
type Result =
  | { state: "signed-out" }
  | { state: "denied" }
  | { state: "unavailable"; message: string }
  | { state: "ready"; roster: AttendanceRoster };
type Row = {
  id: string;
  project_id: string;
  schedule_id: string;
  status: string;
  attendance_revision: number;
  user_id: string | null;
  anonymous_id: string | null;
  check_in_time: string | null;
  check_out_time: string | null;
  profile: {
    full_name: string | null;
    username: string | null;
    email: string | null;
    phone: string | null;
  } | null;
  anonymous_signup: {
    id: string;
    project_id: string;
    name: string | null;
    email: string | null;
    phone_number: string | null;
    confirmed_at: string | null;
  } | null;
};

function projectRoster(project: Project, loadedAt: number): AttendanceRoster {
  const zone = project.project_timezone || DEFAULT_PROJECT_TIMEZONE;
  const availability = getProjectAttendanceAvailability(
    project,
    new Date(loadedAt),
  );
  return {
    id: project.id,
    title: project.title,
    timeZone: zone,
    method: project.verification_method,
    closed:
      !!project.cancelled_at ||
      project.status === "cancelled" ||
      (project.workflow_status ?? "published") !== "published",
    loadedAt,
    opensAt: availability.earliestTime
      ? Date.parse(availability.earliestTime) - QR_EARLY_WINDOW_MS
      : null,
    shifts: listAttendanceSessions(project)
      .sort((a, b) => a.startsAt - b.startsAt)
      .map((shift) => ({
        id: shift.scheduleId,
        label: shift.name || "Shift",
        range: formatShiftRange(
          new Date(shift.startsAt),
          new Date(shift.endsAt),
          zone,
        ),
        startsAt: shift.startsAt,
        endsAt: shift.endsAt,
      })),
    rows: [],
  };
}

function volunteer(
  row: Row,
  projectId: string,
  shifts: Map<string, string | null>,
): Attendance {
  if (row.project_id !== projectId || !isActiveProjectSignupStatus(row.status))
    throw new ReportSourceError("changed");
  const guest =
    !row.user_id &&
    row.anonymous_id &&
    row.anonymous_signup?.id === row.anonymous_id &&
    row.anonymous_signup.project_id === projectId
      ? row.anonymous_signup
      : null;
  const profile = row.user_id ? row.profile : null;
  return {
    id: row.id,
    shift: shifts.get(row.schedule_id) ?? null,
    name:
      profile?.full_name?.trim() ||
      profile?.username ||
      guest?.name?.trim() ||
      (row.user_id ? "Registered volunteer" : "Guest"),
    email: profile?.email || guest?.email || "",
    phone: profile?.phone || guest?.phone_number || "",
    guest: !row.user_id,
    confirmed: !!(row.user_id || guest?.confirmed_at),
    pending: row.status === "pending",
    reviewed: row.attendance_revision !== 0,
    checkIn: row.check_in_time,
    checkOut: row.check_out_time,
  };
}

// Only send the contact fields needed at the door. Keep waiver contents,
// signup answers, private profile ids and confirmation links off this route.
export async function readAttendanceRoster(projectId: string): Promise<Result> {
  try {
    const { user, error, requiresMfa } = await getAuthUser({
      sensitive: true,
      checkMfa: true,
    });
    if (error || requiresMfa || !user) return { state: "signed-out" };
    const admin = getAdminClient();
    const project = await authorizedProject(admin, projectId, user.id);
    if (!project) return { state: "denied" };
    const roster = projectRoster(project, Date.now());
    if (
      roster.method === "signup-only" ||
      roster.opensAt === null ||
      roster.loadedAt < roster.opensAt
    )
      return { state: "ready", roster };

    const aliases = buildScheduleReadIndex(project);
    const rows = await readReportSourcePages<Attendance>(
      async (after, limit) => {
        const query = admin
          .from("project_signups")
          .select(
            `
      id,project_id,user_id,anonymous_id,schedule_id,status,check_in_time,check_out_time,attendance_revision,
      profile:profiles!project_signups_user_id_fkey_profiles(full_name,username,email,phone),
      anonymous_signup:anonymous_signups!project_signups_anonymous_id_fkey(id,project_id,name,email,phone_number,confirmed_at)
    `,
            after ? {} : { count: "exact" },
          )
          .eq("project_id", projectId)
          .in("status", [...ACTIVE_PROJECT_SIGNUP_STATUSES])
          .order("id", { ascending: true })
          .limit(limit);
        const { data, error, count } = await (after
          ? query.gt("id", after)
          : query);
        if (error || !data) throw new ReportSourceError("unavailable");
        return {
          data: (data as unknown as Row[]).map((row) =>
            volunteer(row, projectId, aliases),
          ),
          error: null,
          count,
        };
      },
      createReportSourceBudget(maxRosterSize),
    );
    if (rows.length >= REPORT_SOURCE_PAGE_SIZE) {
      const latest = await authorizedProject(admin, projectId, user.id);
      if (
        !latest ||
        latest.creator_id !== project.creator_id ||
        latest.organization_id !== project.organization_id
      )
        return { state: "denied" };
      if (
        JSON.stringify(projectRoster(latest, roster.loadedAt)) !==
        JSON.stringify(roster)
      )
        throw new ReportSourceError("changed");
    }
    return { state: "ready", roster: { ...roster, rows } };
  } catch (error) {
    const reason =
      error instanceof ReportSourceError ? error.reason : "unavailable";
    return {
      state: "unavailable",
      message:
        reason === "too_large"
          ? "This project has more than 10,000 active signups. Contact support for a full roster."
          : reason === "changed"
            ? "The roster changed while loading. Refresh to get the latest records."
            : "We couldn’t load all attendance records. Try again to see the complete list.",
    };
  }
}
