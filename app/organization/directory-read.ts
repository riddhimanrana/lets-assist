import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createReportSourceBudget,
  readReportSourcePages,
  type ReportSourcePage,
} from "@/lib/organization/report/source-pages";
import type {
  DirectoryMembership,
  DirectoryOrganization,
} from "@/lib/organization/directory";

type Row = Pick<
  DirectoryOrganization,
  "id" | "name" | "type" | "created_at"
> & {
  username: string | null;
  description: string | null;
  logo_url: string | null;
  verified: boolean | null;
  show_members_publicly: boolean | null;
  public_member_count: number | null;
};

const MAX_DIRECTORY_SIZE = 10_000;

// Load only directory fields. Invites, domains and join codes stay behind
// their own authorization checks. Every membership reuses one public card.
export async function readOrganizationDirectory(
  client: SupabaseClient,
  fixtureOnly: boolean,
): Promise<DirectoryOrganization[]> {
  const rows = await readReportSourcePages<Row>((after, limit) => {
    const query = client
      .from("organization_public_read_model")
      .select(
        "id, name, username, description, logo_url, type, verified, created_at, show_members_publicly, public_member_count",
        after ? undefined : { count: "exact" },
      )
      .order("id")
      .limit(limit);
    if (fixtureOnly) query.eq("username", "dvhs-csf");
    if (after) query.gt("id", after);
    return query as unknown as PromiseLike<ReportSourcePage<Row>>;
  }, createReportSourceBudget(MAX_DIRECTORY_SIZE));
  return rows.map(({ show_members_publicly, public_member_count, ...row }) => ({
    ...row,
    username: row.username || row.id,
    verified: row.verified === true,
    description: row.description ?? undefined,
    logo_url: row.logo_url ?? undefined,
    memberCount: show_members_publicly === true ? public_member_count : null,
  }));
}

export async function readDirectoryMemberships(
  client: SupabaseClient,
  userId: string,
): Promise<DirectoryMembership[]> {
  type Membership = DirectoryMembership & { id: string };
  const rows = await readReportSourcePages<Membership>((after, limit) => {
    const query = client
      .from("organization_members")
      .select(
        "id, role, organization_id",
        after ? undefined : { count: "exact" },
      )
      .eq("user_id", userId)
      .eq("status", "active")
      .order("id")
      .limit(limit);
    if (after) query.gt("id", after);
    return query as unknown as PromiseLike<ReportSourcePage<Membership>>;
  }, createReportSourceBudget(MAX_DIRECTORY_SIZE));
  return rows.map(({ organization_id, role }) => ({ organization_id, role }));
}
