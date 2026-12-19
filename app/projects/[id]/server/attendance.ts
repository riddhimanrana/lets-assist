"use server";
import "server-only";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAdminClient } from "@/lib/supabase/admin";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { createClient } from "@/lib/supabase/server";
import { canUserManageProject } from "./access-helpers";

const receipt = z.object({
  outcome: z.enum(["recorded", "already_recorded"]),
  signupId: z.guid(),
  action: z.enum(["check_in", "check_out"]),
  recordedAt: z.iso.datetime({ offset: true }),
});
type Action = z.infer<typeof receipt>["action"];
const denied = {
  success: false,
  error: "Signup not found or access denied.",
} as const;
const unknownResult = {
  success: false,
  error:
    "Couldn’t confirm the recorded time. Refresh the roster before trying again.",
} as const;

function attendanceError(outcome: unknown) {
  switch (outcome) {
    case "project_closed":
      return "This project isn’t open for manual attendance.";
    case "not_approved":
      return "Check the signup approval and guest confirmation first.";
    case "review":
      return "Review this record in Hours to make a correction.";
    case "outside_window":
      return "Check-in opens two hours before this shift and closes when it ends.";
    case "missing_check_in":
      return "Record check-in before checking out.";
    default:
      return unknownResult.error;
  }
}

// The project access check gates the command. The database checks again under
// lock, including the account and signup, and returns the first recorded time.
async function recordAttendance(signupId: string, action: Action) {
  if (!z.guid().safeParse(signupId).success) return denied;
  try {
    const user = await verifiedActionUser();
    if (!user)
      return {
        success: false,
        error: "Sign in again to manage attendance.",
      } as const;
    const admin = getAdminClient();
    const { data: signup, error: signupError } = await admin
      .from("project_signups")
      .select("id, project_id")
      .eq("id", signupId)
      .maybeSingle();
    if (signupError || signup?.id !== signupId || !signup?.project_id)
      return denied;
    const { data: project, error } = await admin
      .from("projects")
      .select("creator_id, organization_id, can_be_managed_by_staff")
      .eq("id", signup.project_id)
      .maybeSingle();
    if (error || !project) return denied;
    const supabase = await createClient();
    if (!(await canUserManageProject(supabase, project, user.id)))
      return denied;
    const { data, error: writeError } = await admin.rpc(
      "record_organizer_attendance",
      {
        p_actor_id: user.id,
        p_project_id: signup.project_id,
        p_signup_id: signupId,
        p_action: action,
      },
    );
    if (writeError) return writeError.code === "42501" ? denied : unknownResult;
    const result = receipt.safeParse(data);
    if (!result.success)
      return { success: false, error: attendanceError(data?.outcome) } as const;
    if (result.data.action !== action || result.data.signupId !== signupId)
      return unknownResult;
    revalidatePath(`/projects/${signup.project_id}`);
    revalidatePath(`/projects/${signup.project_id}/attendance`);
    revalidatePath(`/projects/${signup.project_id}/hours`);
    revalidatePath(`/attend/${signup.project_id}`);
    return {
      success: true,
      recordedAt: result.data.recordedAt,
      alreadyRecorded: result.data.outcome === "already_recorded",
    } as const;
  } catch {
    return unknownResult;
  }
}

export async function checkInParticipant(signupId: string) {
  "use server";
  const result = await recordAttendance(signupId, "check_in");
  return result.success
    ? {
        success: true as const,
        checkInTime: result.recordedAt,
        alreadyRecorded: result.alreadyRecorded,
      }
    : result;
}

export async function checkOutParticipant(signupId: string) {
  "use server";
  const result = await recordAttendance(signupId, "check_out");
  return result.success
    ? {
        success: true as const,
        checkOutTime: result.recordedAt,
        alreadyRecorded: result.alreadyRecorded,
      }
    : result;
}
