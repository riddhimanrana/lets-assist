import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { requirePaperScanAccess } from "../paper-signups/access";
import { loadHoursRoster } from "./load-hours-roster";
import { getProject } from "../actions";
import { HoursClient, type AttendanceHoursSignup } from "./HoursClient";
import type { Project } from "@/types";
import {
  getAttendanceScheduleWindow,
  listAttendanceScheduleIds,
} from "@/lib/attendance/challenge";
import { getPublishStateKey } from "@/lib/projects/hours-publish-key";
import { readAllExportPages } from "@/lib/projects/attendance-export-pagination";
import { readAttendanceIntervals } from "@/lib/projects/paper-signup/intervals";
import type { PaperHoursEntry, HoursWindows } from "./useHoursAttendance";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const result = await getProject(id);
  return {
    title: result.project
      ? `Volunteer hours: ${result.project.title}`
      : "Volunteer hours",
  };
}

export default async function HoursPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: projectId } = await params;
  const { user } = await getAuthUser();
  if (!user) redirect(`/login?redirect=/projects/${projectId}/hours`);
  const access = await requirePaperScanAccess(projectId);
  if (!access.ok) notFound();
  const { data: correctedIds, error: correctionError } = await access.admin.rpc(
    "project_corrected_certificate_ids",
    { p_project_id: projectId, p_actor_id: user.id },
  );
  if (correctionError)
    return (
      <p role="alert" className="p-6">
        Could not load attendance corrections. Refresh to try again.
      </p>
    );
  const corrected = new Set<string>(correctedIds ?? []);
  const admin = access.admin;
  const readSignups = async () => {
    const rows = await readAllExportPages((after, limit) => {
      let query = admin
        .from("project_signups")
        .select(
          `
          id, project_id, created_at, check_in_time, check_out_time, schedule_id,
          user_id, anonymous_id, status, attendance_revision,
          profile:profiles!project_signups_user_id_fkey_profiles(id,full_name,username,email,phone),
          anonymous_signup:anonymous_signups!project_signups_anonymous_id_fkey(id,name,email,phone_number),
          project_attendance_intervals(check_in_time,check_out_time),
          certificates(id,credited_minutes,event_start,event_end,attendance_revision,type)
        `,
        )
        .eq("project_id", projectId)
        .in("status", ["attended", "approved"])
        .order("id")
        .limit(limit);
      if (after) query = query.gt("id", after);
      return query;
    });
    return rows.map(
      (row) =>
        ({
          ...row,
          profile:
            (Array.isArray(row.profile) ? row.profile[0] : row.profile) ??
            undefined,
          anonymous_signup:
            (Array.isArray(row.anonymous_signup)
              ? row.anonymous_signup[0]
              : row.anonymous_signup) ?? undefined,
          certificates: (row.certificates ?? []).map((certificate) => ({
            ...certificate,
            canResendCorrection: corrected.has(certificate.id),
          })),
        }) as AttendanceHoursSignup,
    );
  };
  let signups: AttendanceHoursSignup[];
  let paperEntries: PaperHoursEntry[];
  try {
    ({ signups, paperEntries } = await loadHoursRoster({
      readSignups,
      readPaperIds: () =>
        readAllExportPages((after, limit) => {
          let query = admin
            .from("project_paper_roster_entries")
            .select("id")
            .eq("project_id", projectId)
            .order("id")
            .limit(limit);
          if (after) query = query.gt("id", after);
          return query;
        }),
      readPaperEntries: async () => {
        const rows = await readAllExportPages((after, limit) => {
          let query = admin
            .from("project_paper_roster_entries")
            .select(
              "id,name,schedule_id,batch_id,attendance_intervals,check_in_time,check_out_time",
            )
            .eq("project_id", projectId)
            .order("id")
            .limit(limit);
          if (after) query = query.gt("id", after);
          return query;
        });
        return rows.map((row) => ({
          id: row.id,
          name: row.name,
          schedule_id: row.schedule_id,
          batch_id: row.batch_id,
          intervals: readAttendanceIntervals(
            row.attendance_intervals,
            row.check_in_time,
            row.check_out_time,
          ),
        }));
      },
    }));
  } catch {
    return (
      <p className="p-6" role="alert">
        Could not load the current attendance roster. Refresh to try again.
      </p>
    );
  }
  const project = access.project as Project;
  const windows: HoursWindows = {};
  const scheduleIds = new Set([
    ...listAttendanceScheduleIds(project),
    ...signups.map((signup) => signup.schedule_id),
    ...paperEntries.map((entry) => entry.schedule_id),
  ]);
  for (const scheduleId of scheduleIds) {
    const window = getAttendanceScheduleWindow(project, scheduleId);
    windows[getPublishStateKey(project, scheduleId)] = window
      ? { startsAt: window.startsAt, endsAt: window.endsAt }
      : null;
  }
  return (
    <HoursClient
      project={project}
      initialSignups={signups}
      paperEntries={paperEntries}
      windows={windows}
    />
  );
}
