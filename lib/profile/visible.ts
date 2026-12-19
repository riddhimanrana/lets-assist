import "server-only";

import {
  chunkReportSourceIds,
  createReportSourceBudget,
  readReportSourcePages,
  REPORT_SOURCE_MAX_PROJECTS,
} from "@/lib/organization/report/source-pages";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { getAdminClient } from "@/lib/supabase/admin";
import { getPublicProfileByUsername, type PublicProfileRecord } from "./public";

const FIELDS =
  "id, username, full_name, avatar_url, created_at, profile_visibility, trusted_member";

/** Private profile access uses fresh membership checks, never the public view. */
export async function getVisibleProfileByUsername(username: string) {
  const { user, error } = await getAuthUser();
  if (error) throw new Error("Profile access is temporarily unavailable.");
  if (!user)
    return { ...(await getPublicProfileByUsername(username)), isOwner: false };
  const admin = getAdminClient();
  const result = await admin
    .from("profiles")
    .select(FIELDS)
    .eq("username", username)
    .maybeSingle<PublicProfileRecord>();
  const profile = result.data;
  const isOwner = profile?.id === user.id;
  if (
    result.error ||
    !profile ||
    isOwner ||
    profile.profile_visibility === "public"
  )
    return { ...result, isOwner };
  const memberships = await readReportSourcePages<{
    id: string;
    organization_id: string;
  }>((after, limit) => {
    const query = admin
      .from("organization_members")
      .select("id, organization_id", after ? undefined : { count: "exact" })
      .eq("user_id", profile.id)
      .eq("status", "active");
    if (after) query.gt("id", after);
    return query.order("id", { ascending: true }).limit(limit);
  }, createReportSourceBudget(REPORT_SOURCE_MAX_PROJECTS));
  for (const ids of chunkReportSourceIds(
    memberships.map((m) => m.organization_id),
  )) {
    const viewer = admin
      .from("organization_members")
      .select("organization_id")
      .eq("user_id", user.id)
      .eq("status", "active")
      .in("organization_id", ids);
    if (profile.profile_visibility !== "organization_only")
      viewer.eq("role", "admin");
    const access = await viewer.limit(1);
    if (access.error)
      throw new Error("Profile access is temporarily unavailable.");
    if (access.data?.length) return { ...result, isOwner: false };
  }
  return { data: null, error: null, isOwner: false };
}

/** Admins see identities only for active members of their own organization. */
export async function getOrganizationMemberProfiles(
  organizationId: string,
  ids: string[],
) {
  const { user, error } = await getAuthUser();
  if (error || !user) return { data: [], error };
  const admin = getAdminClient();
  const access = await admin
    .from("organization_members")
    .select("role")
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .eq("status", "active")
    .eq("role", "admin")
    .maybeSingle();
  const allowedIds = new Set<string>([user.id]);
  if (access.data && !access.error) {
    const members = await admin
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .in("user_id", ids);
    if (members.error) return { data: [], error: members.error };
    for (const member of members.data ?? []) allowedIds.add(member.user_id);
  }
  const scopedIds = ids.filter((id) => allowedIds.has(id));
  if (!scopedIds.length) return { data: [], error: null };
  return admin.from("profiles").select(FIELDS).in("id", scopedIds);
}
