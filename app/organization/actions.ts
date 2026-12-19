"use server";
import {
  isOrganizationEnrollmentPaused,
  ENROLLMENT_PAUSED_MESSAGE,
} from "@/lib/organization/enrollment-admission";

import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { createClient } from "@/lib/supabase/server";
import {
  invalidCode,
  isOrganizationId,
  joinAccess,
  readJoinReview,
  type JoinTarget,
} from "./join/access";
import { revalidatePath } from "next/cache";

import {
  removeOrganizationMembership,
  type MembershipTarget,
} from "@/lib/organization/membership-changes";

/** Review a typed code without changing membership. */
export async function previewOrganizationJoin(
  joinCode: string,
  organizationId?: string,
) {
  const result = await readJoinReview(joinCode, organizationId);
  return result.kind === "ready"
    ? { review: result.review }
    : { error: result.error, requiresLogin: result.kind === "signed-out" };
}

/** A tab with an older form has to review its group before it can enroll. */
export async function joinOrganization(
  joinCode: string,
  expected?: JoinTarget,
) {
  if (isOrganizationEnrollmentPaused())
    return { error: ENROLLMENT_PAUSED_MESSAGE };
  if (!expected?.userId || !isOrganizationId(expected.organizationId))
    return { error: "Review the organization and account before joining." };
  const access = await joinAccess(joinCode, expected);
  if (access.kind !== "ready") return { error: access.error };
  const { admin, code, user } = access;
  const { data: joinRows, error: joinError } = await admin.rpc(
    "join_confirmed_organization",
    {
      p_user_id: user.id,
      p_organization_id: expected.organizationId,
      p_join_code: code,
    },
  );
  const joinResult = Array.isArray(joinRows) ? joinRows[0] : joinRows;
  if (joinError)
    return { error: "We couldn’t confirm your membership. Try again." };
  if (!joinResult) return { error: invalidCode };
  if (
    joinResult.organization_id !== expected.organizationId ||
    !joinResult.organization_username ||
    !["joined", "already_member"].includes(joinResult.join_status)
  )
    return {
      error: "We couldn’t verify the organization. Review your code again.",
    };
  const { data: membership, error: membershipError } = await admin
    .from("organization_members")
    .select("status")
    .eq("organization_id", joinResult.organization_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membershipError || !membership) {
    return {
      error: "Your organization membership could not be verified. Try again.",
    };
  }
  if (membership.status !== "active") {
    return {
      error:
        membership.status === "pending"
          ? "Your organization membership is awaiting approval. Contact an organization administrator."
          : "Your organization membership is not active. Contact an organization administrator.",
    };
  }

  // Also invalidate on a recovered response after the first write.
  revalidatePath("/organization/" + joinResult.organization_username);
  revalidatePath("/organization/" + joinResult.organization_id);
  revalidatePath("/organization");
  if (joinResult.join_status === "already_member") {
    return {
      error: "You are already a member of this organization",
      organizationUsername: joinResult.organization_username,
    };
  }

  return {
    success: true,
    organizationUsername: joinResult.organization_username,
  };
}

/**
 * Leave an organization
 */
export async function leaveOrganization(organizationId: string) {
  if (isOrganizationEnrollmentPaused())
    return { error: ENROLLMENT_PAUSED_MESSAGE };
  const supabase = await createClient();

  // Verify the user is authenticated
  const user = await verifiedActionUser();
  if (!user) {
    return { error: "You must be logged in to leave an organization" };
  }

  // Check if user is a member of the organization
  const { data: membership, error: memberError } = (await supabase
    .from("organization_members")
    .select("id, user_id, role, organization:organizations(username)")
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .single()) as {
    data: MembershipTarget | null;
    error: { message: string } | null;
  };

  if (memberError || !membership) {
    return { error: "You are not a member of this organization" };
  }

  if (membership.user_id !== user.id)
    return { error: "Your membership could not be verified." };
  return removeOrganizationMembership(
    supabase,
    organizationId,
    membership,
    user.id,
  );
}
