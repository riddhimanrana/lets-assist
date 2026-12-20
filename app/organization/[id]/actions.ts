"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  isOrganizationEnrollmentPaused,
  ENROLLMENT_PAUSED_MESSAGE,
} from "@/lib/organization/enrollment-admission";
import { safeConsole } from "@/lib/safe-console";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";

import { getRosterViewer } from "./member-roster-read";
import { assignableMemberRoles } from "./members-shared";

async function checkOtherActiveAdmin(
  client: SupabaseClient,
  organizationId: string,
  membershipId: string,
) {
  const { count, error } = await client
    .from("organization_members")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("role", "admin")
    .eq("status", "active")
    .neq("id", membershipId);

  if (error || count == null) return "Failed to verify admin status";
  if (!count)
    return "Promote another active member to admin first. Every organization needs an active admin.";
  return null;
}

function targetMembership(
  client: SupabaseClient,
  organizationId: string,
  membershipId: string,
) {
  return client
    .from("organization_members")
    .select("user_id,role,status")
    .eq("id", membershipId)
    .eq("organization_id", organizationId)
    .maybeSingle();
}

function refreshRoster() {
  revalidatePath("/organization/[id]", "page");
  revalidatePath("/organization");
}

export async function updateMemberRole(
  organizationId: string,
  membershipId: string,
  newRole: string,
) {
  if (newRole !== "admin" && newRole !== "staff" && newRole !== "member") {
    return { error: "Invalid member role" };
  }
  if (isOrganizationEnrollmentPaused())
    return { error: ENROLLMENT_PAUSED_MESSAGE };

  const client = await createClient();
  const viewer = await getRosterViewer(client, organizationId);
  if (!viewer) return { error: "You must be logged in" };
  if (viewer.role !== "admin" && viewer.role !== "staff")
    return { error: "Active admin or staff access is required" };

  const { data: member, error } = await targetMembership(
    client,
    organizationId,
    membershipId,
  );
  if (error || !member) return { error: "Member not found" };
  if (member.status !== "active")
    return { error: "Only active members can change roles." };
  const roles = assignableMemberRoles({
    viewerRole: viewer.role,
    currentUserId: viewer.userId,
    member,
  });
  if (!roles.includes(newRole))
    return { error: "You don't have permission to assign this role" };
  if (newRole === member.role) return { success: true };

  if (member.role === "admin") {
    const reason = await checkOtherActiveAdmin(
      client,
      organizationId,
      membershipId,
    );
    if (reason) return { error: reason };
  }

  // A concurrent role change or deactivation invalidates the permission check.
  // Keep RLS and the database's final-admin trigger in the write path.
  const { data: updated, error: updateError } = await client
    .from("organization_members")
    .update({ role: newRole })
    .eq("id", membershipId)
    .eq("organization_id", organizationId)
    .eq("role", member.role)
    .eq("status", "active")
    .select("id")
    .maybeSingle();

  if (updateError || !updated) {
    safeConsole.error("Error updating member role:", updateError);
    return {
      error:
        "Could not update the role. Refresh the member list and try again.",
    };
  }

  refreshRoster();
  return { success: true };
}

export async function removeMember(
  organizationId: string,
  membershipId: string,
) {
  if (isOrganizationEnrollmentPaused())
    return { error: ENROLLMENT_PAUSED_MESSAGE };

  const client = await createClient();
  const viewer = await getRosterViewer(client, organizationId);
  if (!viewer) return { error: "You must be logged in" };
  if (!viewer.role) return { error: "Active membership is required." };
  const { data: member, error } = await targetMembership(
    client,
    organizationId,
    membershipId,
  );
  if (error || !member) return { error: "Member not found" };
  const self = member.user_id === viewer.userId;
  if (
    !self &&
    viewer.role !== "admin" &&
    !(viewer.role === "staff" && member.role === "member")
  )
    return { error: "You don't have permission to remove this member" };

  if (member.role === "admin") {
    const reason = await checkOtherActiveAdmin(
      client,
      organizationId,
      membershipId,
    );
    if (reason) return { error: reason };
  }

  // Record the auto-join suppression and remove the membership atomically so a
  // later login cannot silently recreate access that was explicitly removed.
  const admin = getAdminClient();
  const { data: removed, error: removeError } = await admin.rpc(
    "remove_organization_member_with_autojoin_suppression",
    {
      p_organization_id: organizationId,
      p_membership_id: membershipId,
      p_removed_by: viewer.userId,
    },
  );

  if (removeError || removed !== true) {
    safeConsole.error("Error removing member:", removeError);
    return { error: "Failed to remove member" };
  }

  refreshRoster();
  return { success: true };
}
