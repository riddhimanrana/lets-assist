"use server";
import {
  isOrganizationEnrollmentPaused,
  ENROLLMENT_PAUSED_MESSAGE,
} from "@/lib/organization/enrollment-admission";
import { safeConsole } from "@/lib/safe-console";

import "server-only";

import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { getAdminClient } from "@/lib/supabase/admin";
import { applyImportedProfileData } from "./shared";
import { isInvitationToken } from "@/lib/organization/invitation-utils";

type AcceptInvitationResult = {
  success: boolean;
  error?: string;
  redirectUrl?: string;
};

export async function acceptInvitation(
  token: string,
): Promise<AcceptInvitationResult> {
  "use server";
  if (!isInvitationToken(token)) {
    return { success: false, error: "Invitation not found" };
  }
  if (isOrganizationEnrollmentPaused())
    return { success: false, error: ENROLLMENT_PAUSED_MESSAGE };
  const { user, error, requiresMfa } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
  });
  if (requiresMfa)
    return {
      success: false,
      error: "Complete two-factor authentication to accept this invitation.",
    };
  if (error || !user) {
    return {
      success: false,
      error: "Please sign in to accept this invitation",
    };
  }

  const supabase = await createClient({ invitationToken: token });
  // Get the invitation
  const { data: invitation, error: invitationReadError } = await supabase
    .from("organization_invitations")
    .select(
      `
      organization_id,email,status,accepted_by,import_job_id,
      invited_full_name,invited_phone,invited_profile_data,
      organization:organizations!organization_invitations_organization_id_fkey(name, username)
    `,
    )
    .eq("token", token)
    .single();

  // A missing row is PGRST116. Any other failure says nothing about whether
  // the invitation exists.
  if (invitationReadError && invitationReadError.code !== "PGRST116") {
    safeConsole.error("Error loading invitation:", invitationReadError);
    return {
      success: false,
      error: "Could not load this invitation. Please try again.",
    };
  }

  if (!invitation) {
    return { success: false, error: "Invitation not found" };
  }

  if (
    invitation.status !== "pending" &&
    !(invitation.status === "accepted" && invitation.accepted_by === user.id)
  ) {
    return {
      success: false,
      error:
        invitation.status === "accepted"
          ? "This invitation has already been accepted"
          : invitation.status === "expired"
            ? "This invitation has expired"
            : "This invitation is no longer valid",
    };
  }

  // Enforce that only the invited email can accept this invitation.
  const invitedEmail = invitation.email.trim().toLowerCase();
  const signedInEmail = user.email?.trim().toLowerCase();

  if (!signedInEmail || signedInEmail !== invitedEmail) {
    return {
      success: false,
      error: `This invitation was sent to ${invitation.email}. Please sign in with that email to continue.`,
    };
  }

  const { data: acceptance, error: acceptanceError } =
    await getAdminClient().rpc("accept_organization_invitation", {
      p_user_id: user.id,
      p_token: token,
    });
  if (acceptanceError || !acceptance || acceptance.status !== "accepted") {
    const messages: Record<string, string> = {
      expired: "This invitation has expired",
      not_found: "Invitation not found",
      invalid: "This invitation is no longer valid",
      email_mismatch: "Sign in with the invited email to continue.",
      membership_inactive:
        "Ask an organization administrator to restore your membership before accepting this invitation.",
    };
    return {
      success: false,
      error:
        messages[acceptance?.status] ??
        "Could not accept this invitation. Please try again.",
    };
  }
  const joinedNow = acceptance.joined_now === true;

  await applyImportedProfileData({
    supabase,
    userId: user.id,
    invitation,
  });

  const org = Array.isArray(invitation.organization)
    ? invitation.organization[0]
    : invitation.organization;
  const organizationPath = org?.username
    ? `/organization/${encodeURIComponent(org.username)}`
    : "/organization";

  // Check if user was just created (within last 2 minutes)
  // If so, redirect to home/dashboard for onboarding first
  const userCreatedAt =
    typeof user.user_metadata?.created_at === "string"
      ? user.user_metadata.created_at
      : null;
  if (joinedNow && userCreatedAt) {
    const createdDate = new Date(userCreatedAt);
    const nowDate = new Date();
    const timeDiffMinutes =
      (nowDate.getTime() - createdDate.getTime()) / (1000 * 60);

    // If user was created less than 2 minutes ago, assume they just signed up
    if (timeDiffMinutes < 2) {
      const homeParams = new URLSearchParams();
      homeParams.set("next", organizationPath);
      return {
        success: true,
        redirectUrl: `/home?${homeParams.toString()}`,
      };
    }
  }

  return {
    success: true,
    redirectUrl: organizationPath,
  };
}
