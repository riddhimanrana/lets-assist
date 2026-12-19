"use server";

import {
  getQrAvailability,
  listAttendanceSessions,
} from "@/lib/attendance/schedule";
import { z } from "zod";

import { createAttendanceQrChallenge } from "@/lib/attendance/challenge";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { getAdminClient } from "@/lib/supabase/admin";
import type { Project } from "@/types";
import { canUserManageProject } from "../server/access-helpers";

const projectIdSchema = z.string().uuid();

type AttendanceQrChallengeResult =
  | { success: true; challenges: Record<string, string> }
  | { success: false; error: string };

export async function createProjectAttendanceQrChallenges(
  projectId: string,
): Promise<AttendanceQrChallengeResult> {
  const parsedProjectId = projectIdSchema.safeParse(projectId);
  if (!parsedProjectId.success) {
    return { success: false, error: "Invalid project." };
  }

  const user = await verifiedActionUser();
  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const admin = getAdminClient();
  const { data: project, error: projectError } = await admin
    .from("projects")
    .select(
      "id, creator_id, organization_id, can_be_managed_by_staff, verification_method, status, session_id, event_type, schedule, project_timezone",
    )
    .eq("id", parsedProjectId.data)
    .maybeSingle();

  if (projectError || !project || project.id !== parsedProjectId.data) {
    return { success: false, error: "Project not found." };
  }

  const typedProject = project as Pick<
    Project,
    | "id"
    | "creator_id"
    | "organization_id"
    | "verification_method"
    | "status"
    | "session_id"
    | "event_type"
    | "schedule"
    | "project_timezone"
  > & { can_be_managed_by_staff?: boolean | null };
  if (!(await canUserManageProject(admin, typedProject, user.id))) {
    return { success: false, error: "You cannot manage this project." };
  }

  if (
    typedProject.verification_method !== "qr-code" ||
    typedProject.status === "cancelled" ||
    !typedProject.session_id
  ) {
    return {
      success: false,
      error: "QR attendance is not available for this project.",
    };
  }

  const challenges: [string, string][] = [];
  const now = Date.now();
  for (const window of listAttendanceSessions(typedProject)) {
    if (getQrAvailability(window, now) !== "scannable") {
      continue;
    }

    const { token } = createAttendanceQrChallenge({
      projectId: typedProject.id,
      sessionId: typedProject.session_id,
      scheduleId: window.scheduleId,
      startsAt: window.startsAt,
      endsAt: window.endsAt,
    });
    challenges.push([window.scheduleId, token]);
  }

  return { success: true, challenges: Object.fromEntries(challenges) };
}
