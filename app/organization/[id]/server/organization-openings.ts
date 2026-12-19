import "server-only";

import { getAdminClient } from "@/lib/supabase/admin";
import { withRetryableSupabaseQuery } from "@/lib/supabase/retry-query";
import { readProjectOccupancy } from "@/lib/projects/occupancy-read";
import { canManageProjectAccess } from "@/lib/projects/management-access";
import { findProjectOpenings } from "@/lib/projects/openings";
import { listProjectShifts } from "@/lib/projects/project-shifts";
import {
  organizationProjectList,
  RECENT_PROJECT_LIMIT,
  PROJECT_OPENINGS_LIMIT,
  type OrganizationProject,
  type ProjectOpenings,
} from "@/lib/organization/project-list";

type Scope = {
  organizationId: string;
  viewerId?: string;
  role: string | null;
  overview: boolean;
};

// The organization page has already checked this session's active role and
// applied project RLS. Never accept a viewer or a list of IDs from a client.
export async function withOrganizationOpenings(
  rows: OrganizationProject[],
  { organizationId, viewerId, role, overview }: Scope,
  now = new Date(),
): Promise<OrganizationProject[]> {
  if (!viewerId || (role !== "admin" && role !== "staff") || !rows.length)
    return rows;

  const ordered = organizationProjectList(rows, now);
  const candidates = (
    overview ? ordered.slice(0, RECENT_PROJECT_LIMIT) : ordered
  )
    .filter(
      ({ project: p, status, window }) =>
        window &&
        (status === "in-progress" || status === "upcoming") &&
        p.status !== "completed" &&
        !p.pause_signups &&
        (p.workflow_status == null || p.workflow_status === "published") &&
        p.organization_id === organizationId &&
        canManageProjectAccess({
          userId: viewerId,
          organizationRole: role,
          creatorId: p.creator_id,
          canBeManagedByStaff: p.can_be_managed_by_staff,
        }),
    )
    .slice(0, PROJECT_OPENINGS_LIMIT);
  if (!candidates.length) return rows;
  const ids = candidates.map(({ project }) => project.id);
  const results = new Map<string, ProjectOpenings>();
  try {
    const counts = await readProjectOccupancy(ids, () =>
      withRetryableSupabaseQuery(() =>
        getAdminClient().rpc("project_occupancy_for_visible_projects", {
          p_organization_id: organizationId,
          p_viewer_id: viewerId,
          p_project_ids: ids,
        }),
      ),
    );
    for (const { project } of candidates) {
      const shifts = listProjectShifts(project);
      if (
        !shifts.length ||
        shifts.some(
          (s) => !Number.isSafeInteger(s.volunteers) || s.volunteers < 1,
        )
      ) {
        results.set(project.id, { state: "unavailable" });
        continue;
      }
      const occupancy = counts[project.id];
      const opening = findProjectOpenings(
        {
          ...project,
          slots_filled: occupancy.slotsFilled,
          slots_filled_by_schedule: occupancy.slotsFilledBySchedule,
        },
        undefined,
        undefined,
        now,
      );
      results.set(
        project.id,
        opening
          ? { state: "available", spots: opening.spots }
          : { state: "full" },
      );
    }
  } catch {
    // Availability is optional. A stale or partial reply must never invent
    // openings, or prevent people reaching the actual roster.
    for (const id of ids) results.set(id, { state: "unavailable" });
  }
  return rows.map((project) =>
    results.has(project.id)
      ? { ...project, openings: results.get(project.id) }
      : project,
  );
}
