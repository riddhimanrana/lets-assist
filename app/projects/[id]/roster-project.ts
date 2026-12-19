import "server-only";
import { ReportSourceError } from "@/lib/organization/report/source-pages";
import type { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { SignupProject } from "./signups/signups-format";
import { canUserManageProject } from "./server/access-helpers";

type Access = {
  creator_id: string;
  workflow_status?: string | null;
  cancelled_at?: string | null;
  organization_id: string | null;
  can_be_managed_by_staff: boolean | null;
};
type Admin = ReturnType<typeof getAdminClient>;

const authorityFields =
  "id, creator_id, organization_id, can_be_managed_by_staff";
export const maxRosterSize = 10_000;

export async function authorizedProject(
  admin: Admin,
  projectId: string,
  userId: string,
) {
  const { data: project, error } = await admin
    .from("projects")
    .select(
      authorityFields +
        ", title, status, schedule, event_type, project_timezone, verification_method, waiver_required, enable_volunteer_comments, signup_form_schema, pause_signups, workflow_status, cancelled_at",
    )
    .eq("id", projectId)
    .maybeSingle<SignupProject & Access>();
  if (error) throw new ReportSourceError("unavailable");
  if (!project || project.id !== projectId) return null;
  if (
    project.creator_id !== userId &&
    !(await canUserManageProject(await createClient(), project, userId))
  )
    return null;
  return project;
}
