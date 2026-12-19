import "server-only";

import { MAX_DIRECTORY_ROWS } from "../members-shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getPublicProfilesByIds } from "@/lib/profile/public";
import { getOrganizationMemberProfiles } from "@/lib/profile/visible";
import {
  chunkReportSourceIds,
  createReportSourceBudget,
  readReportSourcePages,
} from "@/lib/organization/report/source-pages";

type Member = {
  id: string;
  role: "admin" | "staff" | "member";
  joined_at: string;
  user_id: string;
  organization_id: string;
};

type Profile = {
  id: string;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
};

export async function readActiveMemberCount(
  client: SupabaseClient,
  organizationId: string,
) {
  const { count, error } = await client
    .from("organization_members")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("status", "active");
  return error ? null : count;
}

export async function readOrganizationMembers(
  client: SupabaseClient,
  organizationId: string,
  role: string | null,
  remote: boolean,
) {
  const rows = await readReportSourcePages<Member>((after, limit) => {
    const query = client
      .from(
        role ? "organization_members" : "organization_public_member_read_model",
      )
      .select(
        "id, role, joined_at, user_id, organization_id",
        after ? {} : { count: "exact" },
      )
      .eq("organization_id", organizationId);
    // Staff can filter their directory by active and inactive status. Other
    // members see active seats only. Public visibility belongs to the view.
    if (role === "admin" || role === "staff")
      query.in("status", ["active", "inactive"]);
    else if (role) query.eq("status", "active");
    if (after) query.gt("id", after);
    return query.order("id").limit(limit);
  }, createReportSourceBudget(MAX_DIRECTORY_ROWS));

  const profiles = new Map<string, Profile>();
  // Bound the URL length and concurrent requests. The private reader checks
  // current membership, then returns only the viewer or admin-visible people.
  if (!remote) {
    for (const ids of chunkReportSourceIds(rows.map((row) => row.user_id))) {
      const [visible, scoped] = await Promise.all([
        getPublicProfilesByIds(ids),
        role ? getOrganizationMemberProfiles(organizationId, ids) : null,
      ]);
      if (visible.error || scoped?.error)
        throw new Error("Member names are unavailable.");
      for (const profile of [
        ...(visible.data ?? []),
        ...(scoped?.data ?? []),
      ]) {
        const { id, username, full_name, avatar_url } = profile;
        profiles.set(id, { id, username, full_name, avatar_url });
      }
    }
  }
  const priority = { admin: 0, staff: 1, member: 2 };
  return rows
    .sort(
      (a, b) =>
        priority[a.role] - priority[b.role] ||
        a.joined_at.localeCompare(b.joined_at),
    )
    .map((member) => ({
      ...member,
      profiles: remote
        ? {
            id: member.user_id,
            username: `remote_${member.user_id.slice(0, 8)}`,
            full_name: `Remote ${member.role.charAt(0).toUpperCase() + member.role.slice(1)}`,
            avatar_url: null,
          }
        : (profiles.get(member.user_id) ?? null),
    }));
}
