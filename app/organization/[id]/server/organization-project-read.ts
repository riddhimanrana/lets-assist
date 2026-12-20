import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createReportSourceBudget,
  readReportSourcePages,
  REPORT_SOURCE_MAX_PROJECTS,
  ReportSourceError,
  type ReportSourcePage,
} from "@/lib/organization/report/source-pages";
import { safeConsole } from "@/lib/safe-console";
import type { Project } from "@/types";
import { PUBLISHED_WORKFLOW_FILTER } from "@/lib/projects/published-workflow-filter";

// Troop 941 explicitly opted into member discovery of its existing unlisted
// projects. Use the stable, public organization ID, not a claim from the URL or
// a mutable username. This does not change project visibility or link access.
const TROOP_941_ORGANIZATION_ID = "26bc1fa3-7f83-403c-bde1-2737bb71ca79";

/**
 * Admins and staff manage every published project in their own organization,
 * so their organization page lists its unlisted projects too. Nonmembers and
 * ordinary members retain the link-only discovery contract.
 */
const MANAGING_ROLES = new Set(["admin", "staff"]);

export async function readOrganizationProjects(
  client: SupabaseClient,
  organizationId: string,
  viewerRole: string | null,
) {
  const isMember = Boolean(viewerRole);
  const isManager = viewerRole !== null && MANAGING_ROLES.has(viewerRole);
  const showTroopUnlisted =
    isMember && !isManager && organizationId === TROOP_941_ORGANIZATION_ID;
  try {
    const projects = await readReportSourcePages<Project>((after, limit) => {
      // The organization cards need dates, access flags and display text. Omit
      // unrelated project data (documents, signup forms, calendar IDs) on every page.
      let query = client
        .from("projects")
        .select(
          "id, title, description, location, event_type, verification_method, require_login, creator_id, schedule, status, visibility, organization_id, can_be_managed_by_staff, pause_signups, created_at, project_timezone, workflow_status",
          after === null ? { count: "exact" } : undefined,
        )
        .eq("organization_id", organizationId)
        .or(PUBLISHED_WORKFLOW_FILTER)
        .order("id", { ascending: true })
        .limit(limit);
      if (after !== null) query = query.gt("id", after);

      if (isManager) {
        query.in("visibility", ["public", "organization_only", "unlisted"]);
      } else if (showTroopUnlisted) {
        // Preserve existing listed results. Only the additional unlisted branch
        // excludes cancelled records and explicitly named test fixtures.
        query.or(
          "visibility.in.(public,organization_only),and(visibility.eq.unlisted,status.neq.cancelled,title.not.ilike.TEST:*,title.not.ilike.[TEST]*)",
        );
      } else {
        query.in(
          "visibility",
          isMember ? ["public", "organization_only"] : ["public"],
        );
      }
      return query as unknown as PromiseLike<ReportSourcePage<Project>>;
    }, createReportSourceBudget(REPORT_SOURCE_MAX_PROJECTS));

    // The cursor orders by id. Restore newest first only after all pages agree.
    projects.sort(
      (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
    );
    return { data: projects, error: null };
  } catch (error) {
    safeConsole.error("Error fetching projects:", error);
    return {
      data: null,
      error:
        error instanceof ReportSourceError && error.reason === "too_large"
          ? ("too_large" as const)
          : ("unavailable" as const),
    };
  }
}
