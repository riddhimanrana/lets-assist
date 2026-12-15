import "server-only";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  parseProjectScheduleHealth,
  type ProjectScheduleHealthResult,
} from "@/lib/admin/project-schedule-health";

// Server-only read for an already authenticated overview. The database also
// verifies this actor against the current role before returning any rows.
export async function readProjectScheduleHealth(
  userId: string,
): Promise<ProjectScheduleHealthResult> {
  try {
    const { data, error } = await getAdminClient().rpc(
      "get_project_schedule_health",
      {
        p_actor_id: userId,
        p_limit: 25,
      },
    );
    if (error)
      return {
        error:
          "Schedule health is unavailable. No clear status can be confirmed.",
      };
    return parseProjectScheduleHealth(data);
  } catch {
    return {
      error:
        "Schedule health is unavailable. No clear status can be confirmed.",
    };
  }
}
