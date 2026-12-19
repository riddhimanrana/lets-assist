import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createReportSourceBudget,
  chunkReportSourceIds,
  readReportSourcePages,
  REPORT_SOURCE_MAX_PROJECTS,
  type ReportSourcePage,
} from "./report/source-pages";

export type AccountMembership = {
  id: string;
  is_visible: boolean | null;
  public_listing_enabled: boolean;
  organization: {
    id: string;
    name: string;
    username: string | null;
  } | null;
};

// The caller supplies the current session client and its authenticated id.
// Keep organization-wide details, plugin entitlements and join codes out.
export async function readAccountMemberships(
  client: SupabaseClient,
  userId: string,
) {
  const rows = await readReportSourcePages<AccountMembership>(
    (after, limit) => {
      const query = client
        .from("organization_members")
        .select(
          "id,is_visible,public_listing_enabled,organization:organizations!organization_members_organization_id_fkey(id,name,username)",
          after ? undefined : { count: "exact" },
        )
        .eq("user_id", userId)
        .eq("status", "active");
      if (after) query.gt("id", after);
      return query
        .order("id", { ascending: true })
        .limit(limit) as unknown as PromiseLike<
        ReportSourcePage<AccountMembership>
      >;
    },
    createReportSourceBudget(REPORT_SOURCE_MAX_PROJECTS),
  );
  return rows
    .map((row) => {
      const org = row.organization;
      if (!org?.id || !org.name)
        throw new Error("Could not load your organization.");
      return {
        membershipId: row.id,
        eligible: row.is_visible !== false,
        listed: row.public_listing_enabled,
        organizationId: org.id,
        name: org.name,
        handle: org.username || org.id,
      };
    })
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) ||
        a.organizationId.localeCompare(b.organizationId),
    );
}

export type MembershipListing = {
  membershipId: string;
  organizationId: string;
  name: string;
  listed: boolean;
  directoryPublic: boolean;
};

export async function readMembershipListings(
  client: SupabaseClient,
  userId: string,
): Promise<MembershipListing[]> {
  const groups = (await readAccountMemberships(client, userId)).filter(
    (group) => group.eligible,
  );
  const open = new Set<string>();
  for (const ids of chunkReportSourceIds(
    groups.map((group) => group.organizationId),
  )) {
    // The public view includes enforced chapter restrictions even for an owner.
    const { data, error, count } = await client
      .from("organization_public_read_model")
      .select("id", { count: "exact" })
      .in("id", ids)
      .eq("show_members_publicly", true);
    if (error || !data || count !== data.length)
      throw new Error("Could not load directory settings.");
    for (const row of data) open.add(row.id);
  }
  return groups.map(({ membershipId, organizationId, name, listed }) => ({
    membershipId,
    organizationId,
    name,
    listed,
    directoryPublic: open.has(organizationId),
  }));
}
