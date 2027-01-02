import "server-only";

import type { OrganizationPluginAccessRole } from "@/types";
import type { OrganizationMembershipQueryClient } from "./active-membership";

// Pages need to distinguish a failed lookup from a visitor with no membership.
// Keep the role and scope checks in sync with the audited plugin reader.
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
