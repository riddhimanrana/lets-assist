"use server";

import { redirect } from "next/navigation";
import { buildMfaRedirectPath } from "@/lib/auth/mfa";
import { staffInvitationPath, staffReviewPath } from "@/lib/auth/account-entry";
import { applyStaffInviteForUser } from "@/lib/organization/staff-invite";
import { buildStaffInviteRedirectPath } from "@/lib/organization/staff-invite-outcome";
import { getAuthUser } from "@/lib/supabase/auth-helpers";

export async function acceptStaffInvitation(
  expectedActor: string,
  token: string,
  organization: string,
) {
  const review = staffInvitationPath(token, organization);
  if (review === staffReviewPath) redirect(review);
  const { user, error, requiresMfa } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
  });
  if (requiresMfa) redirect(buildMfaRedirectPath(review));
  if (error || !user || user.id !== expectedActor) redirect(review);
  // The existing atomic redemption verifies the issuer, token, membership
  // and expiration again under the organization lock.
  const outcome = await applyStaffInviteForUser({
    userId: user.id,
    staffToken: token,
    orgUsername: organization,
  });
  if (outcome.retryable || outcome.status === "paused") {
    redirect(review + "&retry=1");
  }
  if (outcome.status !== "success") redirect(staffReviewPath);
  redirect(buildStaffInviteRedirectPath(outcome));
}
