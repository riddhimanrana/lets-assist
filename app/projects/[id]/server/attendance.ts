"use server";
import { safeConsole } from "@/lib/safe-console";

import "server-only";
import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { revalidatePath } from "next/cache";
import { getAdminClient } from "@/lib/supabase/admin";
import { resolveServerCheckoutTime } from "@/lib/attendance/checkout";
import type { Signup } from "@/types/signup";
import { canUserManageProject } from "./access-helpers";

const attendanceColumns =
  "id, project_id, schedule_id, status, check_in_time, check_out_time";

function canRecordAttendance(status: string) {
  return status === "approved" || status === "attended";
}

async function recordAttendance(
  admin: ReturnType<typeof getAdminClient>,
  signup: Pick<
    Signup,
    "id" | "project_id" | "schedule_id" | "status" | "check_in_time"
  >,
  change: { check_in_time: string } | { check_out_time: string },
) {
  const scope = {
    id: signup.id,
    project_id: signup.project_id,
    schedule_id: signup.schedule_id,
  };
  const update = admin
    .from("project_signups")
    .update({ ...change, status: "attended" })
    .match(scope)
    .eq("status", signup.status)
    .is("check_out_time", null);

  const guardedUpdate =
    signup.check_in_time === null
      ? update.is("check_in_time", null)
      : update.eq("check_in_time", signup.check_in_time);
  const { data: saved, error } = await guardedUpdate
    .select("check_in_time, check_out_time")
    .maybeSingle();
  if (error) return null;
  if (saved) return { row: saved, updated: true };

  // A competing writer may have recorded attendance for this same session.
  // Never retry the write against a changed signup or a different check-in.
  const { data: current, error: readError } = await admin
    .from("project_signups")
    .select("check_in_time, check_out_time")
    .match(scope)
    .eq("status", "attended")
    .maybeSingle();
  if (
    readError ||
    !current ||
    (signup.check_in_time !== null &&
      current.check_in_time !== signup.check_in_time)
  ) {
    return null;
  }
  return { row: current, updated: false };
}

export async function checkInParticipant(
  signupId: string,
): Promise<{ success: boolean; error?: string }> {
  "use server";
  try {
    const supabase = await createClient();
    const { user } = await getAuthUser({ sensitive: true });
    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const { data: signup, error: fetchError } = await supabase
      .from("project_signups")
      .select(attendanceColumns)
      .eq("id", signupId)
      .single();

    if (fetchError || !signup) {
      return {
        success: false,
        error: "Signup record not found",
      };
    }

    const { data: project } = await supabase
      .from("projects")
      .select("creator_id, organization_id, can_be_managed_by_staff")
      .eq("id", signup.project_id)
      .maybeSingle();

    if (!project || !(await canUserManageProject(supabase, project, user.id))) {
      return { success: false, error: "Unauthorized" };
    }

    const failure = { success: false, error: "Failed to update check-in time" };
    if (!canRecordAttendance(signup.status)) return failure;
    if (signup.check_in_time) return { success: true };
    if (signup.check_out_time !== null) return failure;

    const result = await recordAttendance(getAdminClient(), signup, {
      check_in_time: new Date().toISOString(),
    });
    if (!result?.row.check_in_time) return failure;
    if (result.updated) {
      revalidatePath(`/projects/${signup.project_id}`);
    }

    return { success: true };
  } catch (error) {
    safeConsole.error("Error checking in participant:", error);
    return {
      success: false,
      error: "An unexpected error occurred",
    };
  }
}

/**
 * Manually checks out a participant using the server clock. This organizer
 * path is intentionally separate from participant self-checkout so every
 * update is protected by the shared project-management authorization rules.
 */
export async function checkOutParticipant(
  signupId: string,
): Promise<{ success: boolean; checkOutTime?: string; error?: string }> {
  "use server";
  try {
    const supabase = await createClient();
    const { user, error: authError } = await getAuthUser({
      sensitive: true,
      checkMfa: true,
    });
    if (authError || !user) {
      return { success: false, error: "Authentication required" };
    }

    const admin = getAdminClient();
    const { data: signup, error: signupError } = await admin
      .from("project_signups")
      .select(attendanceColumns)
      .eq("id", signupId)
      .maybeSingle();

    if (signupError || !signup) {
      return {
        success: false,
        error: "Signup record not found or access denied",
      };
    }

    const { data: project, error: projectError } = await admin
      .from("projects")
      .select("creator_id, organization_id, can_be_managed_by_staff")
      .eq("id", signup.project_id)
      .maybeSingle();

    if (
      projectError ||
      !project ||
      !(await canUserManageProject(supabase, project, user.id))
    ) {
      return {
        success: false,
        error: "Signup record not found or access denied",
      };
    }

    const checkout = resolveServerCheckoutTime(signup.check_in_time);
    if (!checkout.ok) {
      return {
        success: false,
        error:
          checkout.reason === "missing_check_in"
            ? "Cannot check out before check-in"
            : "The recorded check-in time is invalid",
      };
    }

    const failure = { success: false, error: "Failed to update checkout time" };
    if (!canRecordAttendance(signup.status)) return failure;
    const result =
      signup.check_out_time !== null
        ? { row: signup, updated: false }
        : await recordAttendance(admin, signup, {
            check_out_time: checkout.checkOutTime,
          });
    if (!result?.row.check_out_time) return failure;
    const checkOutTime = result.row.check_out_time;
    const end = Date.parse(checkOutTime);
    if (!Number.isFinite(end) || end < Date.parse(signup.check_in_time)) {
      return failure;
    }

    if (result.updated) {
      revalidatePath(`/projects/${signup.project_id}`);
      revalidatePath(`/projects/${signup.project_id}/attendance`);
      revalidatePath(`/projects/${signup.project_id}/hours`);
      revalidatePath(`/attend/${signup.project_id}`);
    }

    return { success: true, checkOutTime };
  } catch (error) {
    safeConsole.error("Error checking out participant:", error);
    return { success: false, error: "An unexpected error occurred" };
  }
}
