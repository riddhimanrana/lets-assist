"use server";
import {
  isOrganizationEnrollmentPaused,
  ENROLLMENT_PAUSED_MESSAGE,
} from "@/lib/organization/enrollment-admission";
import {
  adminHandoffError,
  membershipWriteError,
  refreshMembershipViews,
  removeOrganizationMembership,
  type MembershipTarget,
} from "@/lib/organization/membership-changes";
import { activeOrganizationRole } from "@/lib/projects/management-access";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { createClient } from "@/lib/supabase/server";

async function currentMembership(organizationId: string, membershipId: string) {
  if (isOrganizationEnrollmentPaused())
    return { error: ENROLLMENT_PAUSED_MESSAGE };
  const supabase = await createClient();
  const user = await verifiedActionUser();
  if (!user) return { error: "Sign in to manage members." };
  const [actor, target] = await Promise.all([
    supabase
      .from("organization_members")
      .select("role, status")
      .eq("organization_id", organizationId)
      .eq("user_id", user.id)
      .single(),
    supabase
      .from("organization_members")
      .select("id, user_id, role, organization:organizations(username)")
      .eq("organization_id", organizationId)
      .eq("id", membershipId)
      .single<MembershipTarget>(),
  ]);
  if (target.error || !target.data || target.data.id !== membershipId)
    return { error: "Member not found." };
  const role = actor.error ? null : activeOrganizationRole(actor.data);
  if (!role && target.data.user_id !== user.id)
    return { error: "Active organization access is required." };
  return { supabase, userId: user.id, role, target: target.data };
}

export async function updateMemberRole(
  organizationId: string,
  membershipId: string,
  newRole: string,
) {
  if (!["admin", "staff", "member"].includes(newRole))
    return { error: "Invalid member role" };
  const context = await currentMembership(organizationId, membershipId);
  if ("error" in context) return { error: context.error };
  const { supabase, userId, role, target } = context;
  if (userId === target.user_id)
    return { error: "Ask another admin to change your role." };
  if (
    role !== "admin" &&
    !(role === "staff" && target.role === "member" && newRole === "staff")
  )
    return { error: "You don’t have permission to assign this role." };
  if (target.role === newRole) return { success: true };
  const problem = await adminHandoffError(supabase, organizationId, target);
  if (problem) return { error: problem };

  // Compare the role and person we just checked, then verify the committed row.
  const { data: updated, error } = await supabase
    .from("organization_members")
    .update({ role: newRole })
    .eq("id", membershipId)
    .eq("organization_id", organizationId)
    .eq("user_id", target.user_id)
    .eq("role", target.role)
    .select("id, user_id, role")
    .maybeSingle();
  if (
    error ||
    updated?.id !== membershipId ||
    updated.user_id !== target.user_id ||
    updated.role !== newRole
  ) {
    return { error: membershipWriteError(error?.code) };
  }
  refreshMembershipViews(organizationId, target);
  return { success: true };
}

export async function removeMember(
  organizationId: string,
  membershipId: string,
) {
  const context = await currentMembership(organizationId, membershipId);
  if ("error" in context) return { error: context.error };
  const { supabase, userId, role, target } = context;
  if (
    userId !== target.user_id &&
    role !== "admin" &&
    !(role === "staff" && target.role === "member")
  ) {
    return { error: "You don’t have permission to remove this member." };
  }
  return removeOrganizationMembership(supabase, organizationId, target, userId);
}
