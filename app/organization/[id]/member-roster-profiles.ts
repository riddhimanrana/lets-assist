import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { chunkReportSourceIds } from "@/lib/organization/report/source-pages";
import {
  getPublicProfilesByIds,
  type PublicProfileRecord,
} from "@/lib/profile/public";
import { getOrganizationMemberProfiles } from "@/lib/profile/visible";
import { readRosterRows } from "./member-roster-read";
import type { OrganizationMember } from "./members-shared";

type Membership = Omit<OrganizationMember, "profiles">;
type Profile = Pick<
  PublicProfileRecord,
  "id" | "username" | "full_name" | "avatar_url"
>;

export async function readVisibleRoster({
  client,
  organizationId,
  viewerRole,
  viewerId,
  remote,
}: {
  client: SupabaseClient;
  organizationId: string;
  viewerRole: string | null;
  viewerId: string | undefined;
  remote: boolean;
}): Promise<OrganizationMember[]> {
  const rows = await readRosterRows<Membership>(
    client,
    organizationId,
    viewerRole ? "members" : "public",
    "id, role, joined_at, user_id",
  );

  // Limit each profile lookup to a small URL and index once, even for large clubs.
  const profiles = new Map<string, Profile>();
  const add = ({ id, username, full_name, avatar_url }: Profile) => {
    profiles.set(id, { id, username, full_name, avatar_url });
  };
  const ids = rows.map((row) => row.user_id);
  for (const chunk of chunkReportSourceIds(ids)) {
    const result = await getPublicProfilesByIds(chunk);
    if (result.error) throw new Error("Could not load member profiles.");
    result.data.forEach(add);
  }
  // The private reader independently checks admin authority and active membership.
  // A non-admin can only resolve their own missing profile.
  if (!remote && viewerRole) {
    const missing = ids.filter(
      (id) => !profiles.has(id) && (viewerRole === "admin" || id === viewerId),
    );
    for (const chunk of chunkReportSourceIds(missing)) {
      const result = await getOrganizationMemberProfiles(organizationId, chunk);
      if (result.error) throw new Error("Could not load member profiles.");
      result.data?.forEach(add);
    }
  }

  const rank = { admin: 0, staff: 1, member: 2 };
  return rows
    .sort((a, b) => rank[a.role] - rank[b.role])
    .map((member) => ({
      ...member,
      profiles:
        profiles.get(member.user_id) ??
        (remote
          ? {
              username: `remote_${member.user_id.slice(0, 8)}`,
              full_name: `Remote ${member.role.charAt(0).toUpperCase() + member.role.slice(1)}`,
              avatar_url: null,
            }
          : null),
    }));
}
