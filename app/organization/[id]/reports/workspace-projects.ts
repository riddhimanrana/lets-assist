"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { getActiveOrganizationMembershipRole } from "@/lib/organization/active-membership";
import { canManageProjectAccess } from "@/lib/projects/management-access";
import { PUBLISHED_WORKFLOW_FILTER } from "@/lib/projects/published-workflow-filter";

const optionsSchema = z.object({
  organizationId: z.string().uuid(),
  page: z.number().int().min(0).max(10000).default(0),
  search: z.string().trim().max(120).default(""),
  requiredOnly: z.boolean().default(false),
});
export type WorkspaceProject = {
  id: string;
  title: string;
  waiverRequired: boolean;
  requiresPaperSignature: boolean;
  canManage: boolean;
};
export type WorkspaceProjectResult =
  { projects: WorkspaceProject[]; more: boolean } | { error: string };

export async function getWorkspaceProjects(
  options: z.input<typeof optionsSchema>,
): Promise<WorkspaceProjectResult> {
  const parsed = optionsSchema.safeParse(options);
  if (!parsed.success) return { error: "Invalid project filters." };
  const { organizationId, page, search, requiredOnly } = parsed.data;
  const client = await createClient();
  const { user } = await getAuthUser({ sensitive: true });
  if (!user) return { error: "Sign in to view organization projects." };
  const role = await getActiveOrganizationMembershipRole(
    client,
    organizationId,
    user.id,
  );
  if (role !== "admin" && role !== "staff")
    return { error: "Organization staff access required." };

  const pageSize = 20;
  let query = client
    .from("projects")
    .select(
      "id,title,waiver_required,waiver_disable_esignature,creator_id,can_be_managed_by_staff",
    )
    .eq("organization_id", organizationId)
    .or(PUBLISHED_WORKFLOW_FILTER);
  if (requiredOnly) query = query.eq("waiver_required", true);
  if (search)
    query = query.ilike("title", `%${search.replace(/[\\%_]/g, "\\$&")}%`);
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id")
    .range(page * pageSize, (page + 1) * pageSize);
  if (error || !data) return { error: "Could not load organization projects." };
  return {
    more: data.length > pageSize,
    projects: data.slice(0, pageSize).map((p) => ({
      id: p.id,
      title: p.title,
      waiverRequired: p.waiver_required === true,
      requiresPaperSignature:
        p.waiver_required === true && p.waiver_disable_esignature === true,
      canManage: canManageProjectAccess({
        creatorId: p.creator_id,
        userId: user.id,
        organizationRole: role,
        canBeManagedByStaff: p.can_be_managed_by_staff,
      }),
    })),
  };
}
