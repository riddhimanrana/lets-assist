import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrganizationPluginAccessRole } from "@/types";

export type OrganizationMembershipQueryClient = Pick<SupabaseClient, "from">;

export async function readActiveOrganizationMembership(
  client: OrganizationMembershipQueryClient,
  organizationId: string,
  userId: string,
): Promise<{ role: OrganizationPluginAccessRole | null; error: boolean }> {
  const { data, error } = await client
    .from("organization_members")
    .select("role,status")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();

  if (error) return { role: null, error: true };
  if (
    data?.role === "admin" ||
    data?.role === "staff" ||
    data?.role === "member"
  ) {
    return { role: data.role, error: false };
  }
  return { role: null, error: false };
}

export async function getActiveOrganizationMembershipRole(
  client: OrganizationMembershipQueryClient,
  organizationId: string,
  userId: string,
): Promise<OrganizationPluginAccessRole | null> {
  const { role } = await readActiveOrganizationMembership(
    client,
    organizationId,
    userId,
  );
  return role;
}

export async function hasActiveOrganizationAdminMembership(
  client: OrganizationMembershipQueryClient,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  return (
    (await getActiveOrganizationMembershipRole(
      client,
      organizationId,
      userId,
    )) === "admin"
  );
}
