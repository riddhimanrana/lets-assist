import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withRetryableSupabaseQuery } from "@/lib/supabase/retry-query";
import { readKeysetRows } from "@/lib/supabase/read-keyset";
import type { Project } from "@/types";
import {
  ACTIVE_PROJECT_SIGNUP_STATUSES,
  isActiveProjectSignupStatus,
} from "./availability";
import { buildScheduleReadIndex } from "./schedule-read-index";
import { readProjectOccupancy } from "./occupancy-read";

type Row = { id: string; schedule_id: string | null; status: string };
type Capacity = {
  remaining: Record<string, number>;
  attended: Record<string, number>;
};
function capacities(project: Project) {
  const slots = new Map<string, number>();
  const add = (id: string, n: unknown) => {
    const value = Number(n);
    slots.set(id, Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
  };
  const { oneTime, multiDay, sameDayMultiArea } = project.schedule ?? {};
  switch (project.event_type) {
    case "oneTime":
      if (oneTime) add("oneTime", oneTime.volunteers);
      break;
    case "multiDay":
      multiDay?.forEach((day, i) =>
        day.slots.forEach((slot, j) =>
          add(`${day.date}-${i}-${j}`, slot.volunteers),
        ),
      );
      break;
    case "sameDayMultiArea":
      sameDayMultiArea?.roles.forEach((role) =>
        add(role.name, role.volunteers),
      );
  }
  return slots;
}

// Server component only, after project visibility and manager checks. The
// browser receives schedule counts, never other volunteers' IDs or times.
export async function readProjectCapacity(
  project: Project,
  db: SupabaseClient,
  manager: boolean,
): Promise<Capacity> {
  const remaining = capacities(project);
  if (!remaining.size) return { remaining: {}, attended: {} };
  const aliases = buildScheduleReadIndex(project);
  const attended = new Map<string, number>();
  function record(id: string | null, count: number, present = false) {
    const slot = id && aliases.get(id);
    if (!slot || !remaining.has(slot)) return;
    remaining.set(slot, Math.max(0, remaining.get(slot)! - count));
    if (present) attended.set(slot, (attended.get(slot) ?? 0) + count);
  }
  if (
    !manager &&
    project.visibility === "public" &&
    (project.workflow_status == null || project.workflow_status === "published")
  ) {
    const summaries = await readProjectOccupancy([project.id], () =>
      withRetryableSupabaseQuery(() =>
        db.rpc("project_occupancy_for_visible_projects", {
          p_project_ids: [project.id],
          p_viewer_id: null,
          p_organization_id: null,
        }),
      ),
    );
    for (const [id, count] of Object.entries(
      summaries[project.id].slotsFilledBySchedule,
    ))
      record(id, count);
  } else {
    // The feed RPC intentionally excludes personal unlisted projects and
    // drafts. Managers also need attendance counts. Read both in one pass.
    const rows = await readKeysetRows<Row>((after) => {
      const query = db
        .from("project_signups")
        .select("id,schedule_id,status", after ? {} : { count: "exact" })
        .eq("project_id", project.id)
        .in("status", [...ACTIVE_PROJECT_SIGNUP_STATUSES])
        .order("id")
        .limit(500);
      return after ? query.gt("id", after) : query;
    });
    if (!rows) throw new Error("Project availability is unavailable");
    for (const row of rows) {
      if (isActiveProjectSignupStatus(row.status))
        record(row.schedule_id, 1, manager && row.status === "attended");
    }
  }
  return {
    remaining: Object.fromEntries(remaining),
    attended: Object.fromEntries(attended),
  };
}
