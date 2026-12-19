import "server-only";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient } from "@/lib/supabase/admin";
import { safeConsole } from "@/lib/safe-console";

export type MembershipTarget = {
  id: string;
  role: string;
  user_id: string;
  organization?: { username: string } | { username: string }[] | null;
};

const needsAdmin =
  "Promote another active member to admin before removing the last active admin.";
const changed =
  "Membership changed while you were working. Refresh the member list and try again.";

export function membershipWriteError(code?: string) {
  if (code === "23514") return needsAdmin;
  if (code === "55P03" || code === "40001") return changed;
  if (code === "42501")
    return "You no longer have permission to change this membership.";
  return "Couldn’t confirm the membership change. Refresh the member list before trying again.";
}

export function refreshMembershipViews(
  organizationId: string,
  target: MembershipTarget,
) {
  const relation = Array.isArray(target.organization)
    ? target.organization[0]
    : target.organization;
  revalidatePath("/organization");
  revalidatePath("/organization/" + organizationId);
  if (relation?.username) revalidatePath("/organization/" + relation.username);
}

/** A helpful early response for either route. Only the database can judge the
 * final state under concurrent departures, suspensions and role changes. */
export async function adminHandoffError(
  client: SupabaseClient,
  organizationId: string,
  target: MembershipTarget,
) {
  if (target.role !== "admin") return null;
  const { count, error } = await client
    .from("organization_members")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("role", "admin")
    .eq("status", "active")
    .neq("id", target.id);
  if (error || count == null)
    return "Couldn’t verify the other active admins. Try again.";
  return count > 0 ? null : needsAdmin;
}

/** Call only after checking the current user and the scoped target. The RPC
 * repeats the actor check and records the verified-domain opt-out atomically. */
export async function removeOrganizationMembership(
  client: SupabaseClient,
  organizationId: string,
  target: MembershipTarget,
  actorId: string,
) {
  const problem = await adminHandoffError(client, organizationId, target);
  if (problem) return { error: problem };
  const { data: removed, error } = await getAdminClient().rpc(
    "remove_organization_member_with_autojoin_suppression",
    {
      p_organization_id: organizationId,
      p_membership_id: target.id,
      p_removed_by: actorId,
    },
  );
  if (error || removed !== true) {
    safeConsole.error("Could not confirm organization member removal.", {
      code: error?.code,
    });
    return { error: membershipWriteError(error?.code) };
  }
  refreshMembershipViews(organizationId, target);
  return { success: true };
}
