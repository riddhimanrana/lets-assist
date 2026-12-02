import "server-only";
import { safeConsole } from "@/lib/safe-console";

import { cookies } from "next/headers";
import { getAttendanceScheduleWindow } from "@/lib/attendance/schedule";
import { createClient } from "@/lib/supabase/server";
import {
  getAttendancePresenceCookieName,
  verifyAttendancePresence,
} from "@/lib/attendance/challenge";
import type { Project } from "@/types";

export const CHECKOUT_CAPABILITY_GRACE_MS = 2 * 60 * 60 * 1000;
export const CHECKOUT_CAPABILITY_FALLBACK_MS = 12 * 60 * 60 * 1000;

export async function requireAttendancePresence(
  projectId: string,
  scheduleId: string,
) {
  const cookieStore = await cookies();
  const token = cookieStore.get(
    getAttendancePresenceCookieName(projectId),
  )?.value;
  return verifyAttendancePresence(token, { projectId, scheduleId });
}

type MinimalProject = Pick<
  Project,
  "event_type" | "schedule" | "project_timezone"
>;

export async function getScheduledCheckoutTime(
  supabase: Awaited<ReturnType<typeof createClient>>,
  projectId: string,
  scheduleId: string,
  fallbackDate: Date,
): Promise<string | null> {
  const { data: project, error } = await supabase
    .from("projects")
    .select("event_type, schedule, project_timezone")
    .eq("id", projectId)
    .single();

  if (error) {
    safeConsole.error(
      "[getScheduledCheckoutTime] Error fetching project schedule:",
      error,
    );
    return null;
  }

  if (!project) {
    safeConsole.warn(
      "[getScheduledCheckoutTime] Project not found for id:",
      projectId,
    );
    return null;
  }

  if (!project.schedule) return null;
  const window = getAttendanceScheduleWindow(
    project as MinimalProject,
    scheduleId,
  );
  return window
    ? new Date(Math.max(window.endsAt, fallbackDate.getTime())).toISOString()
    : null;
}
