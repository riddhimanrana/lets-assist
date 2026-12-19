import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createReportSourceBudget,
  readReportSourcePages,
  REPORT_SOURCE_MAX_PROJECTS,
  type ReportSourcePage,
} from "@/lib/organization/report/source-pages";
import type { OrganizationProject } from "@/lib/organization/project-list";
import { PUBLISHED_WORKFLOW_FILTER } from "@/lib/projects/published-workflow-filter";

import { applyOrganizationProjectVisibility } from "@/lib/organization/project-visibility";

export async function readOrganizationProjects(
  client: SupabaseClient,
  organizationId: string,
  viewerRole: string | null,
  overview = false,
) {
  const fields =
    "id, title, location, event_type, schedule, status, workflow_status, project_timezone, organization_id, creator_id, can_be_managed_by_staff, visibility, verification_method, pause_signups, created_at";
  const data = await readReportSourcePages<OrganizationProject>(
    (after, limit) => {
      const query = client
        .from("projects")
        .select(
          overview ? fields : fields + ", description",
          after ? undefined : { count: "exact" },
        )
        .eq("organization_id", organizationId)
        .or(PUBLISHED_WORKFLOW_FILTER);

      applyOrganizationProjectVisibility(query, organizationId, viewerRole);
      if (after) query.gt("id", after);
      return query
        .order("id", { ascending: true })
        .limit(limit) as unknown as PromiseLike<
        ReportSourcePage<OrganizationProject>
      >;
    },
    createReportSourceBudget(REPORT_SOURCE_MAX_PROJECTS),
  );
  data.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return { data };
}
