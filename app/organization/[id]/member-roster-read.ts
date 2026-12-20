import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getActiveOrganizationMembershipRole } from "@/lib/organization/active-membership";
import {
  createReportSourceBudget,
  readReportSourcePages,
  REPORT_SOURCE_MAX_RECORDS,
  type ReportSourcePage,
} from "@/lib/organization/report/source-pages";

export async function getRosterViewer(
  client: SupabaseClient,
  organizationId: string,
) {
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user) return null;

  const role = await getActiveOrganizationMembershipRole(
    client,
    organizationId,
    user.id,
  );
  return { userId: user.id, role };
}

/** Uses the calling session's RLS. Staff-only columns require a fresh role check first. */
export function readRosterRows<Row extends { id: string }>(
  client: SupabaseClient,
  organizationId: string,
  source: "public" | "members" | "directory",
  fields: string,
) {
  return readReportSourcePages<Row>((after, limit) => {
    let query = client
      .from(
        source === "public"
          ? "organization_public_member_read_model"
          : "organization_members",
      )
      .select(fields, after === null ? { count: "exact" } : undefined)
      .eq("organization_id", organizationId)
      .order("id")
      .limit(limit);
    // The public view already excludes removed and hidden memberships.
    if (source !== "public")
      query = query.or("status.is.null,status.neq.removed");
    if (source === "directory") query = query.eq("is_visible", true);
    if (after !== null) query = query.gt("id", after);
    return query as unknown as PromiseLike<ReportSourcePage<Row>>;
  }, createReportSourceBudget(REPORT_SOURCE_MAX_RECORDS));
}
