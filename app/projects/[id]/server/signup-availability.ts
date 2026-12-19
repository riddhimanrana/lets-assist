"use server";

import "server-only";
import { revalidatePath } from "next/cache";
import { safeConsole } from "@/lib/safe-console";
import { createClient } from "@/lib/supabase/server";
import { canCurrentUserManageProject } from "./access";

export async function togglePauseSignups(
  projectId: string,
  pauseState: boolean,
) {
  "use server";
  try {
    const isAllowed = await canCurrentUserManageProject(projectId);

    if (!isAllowed) {
      return { error: "You don't have permission to modify this project" };
    }

    if (typeof pauseState !== "boolean")
      return { error: "Choose whether to pause signups." };
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("projects")
      .update({ pause_signups: pauseState })
      .eq("id", projectId)
      .select("id, pause_signups")
      .maybeSingle();
    if (error || data?.id !== projectId || data.pause_signups !== pauseState) {
      safeConsole.error("Could not confirm the signup status change.", {
        code: error?.code,
      });
      return {
        error:
          "Couldn’t confirm the change. Refresh to check signup availability.",
      };
    }

    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/signups`);

    return { success: true };
  } catch (error) {
    safeConsole.error("Error toggling pause state:", error);
    return { error: "An unexpected error occurred" };
  }
}
