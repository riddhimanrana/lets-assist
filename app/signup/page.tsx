import { redirect } from "next/navigation";
import { Metadata } from "next";
import SignupClient from "./SignupClient";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { applyStaffInviteForUser } from "@/lib/organization/staff-invite";
import { buildStaffInviteRedirectPath } from "@/lib/organization/staff-invite-outcome";
import { authContinuation } from "@/lib/organization/invitation-preview";

export const metadata: Metadata = {
  title: "Sign Up",
  description:
    "Join Let's Assist and start making a difference by finding volunteering opportunities.",
};

interface SignupPageProps {
  searchParams: Promise<{
    redirect?: string;
    staff_token?: string;
    org?: string;
    email?: string;
    invite_token?: string;
    member_token?: string;
    token?: string;
  }>;
}

export default async function SignupPage({ searchParams }: SignupPageProps) {
  const params = await searchParams;
  const { staff_token, org } = params;
  const { destination, invitation, email } = authContinuation(params);
  const { user } = await getAuthUser({ allowMfaPending: true });

  if (user && invitation) redirect(destination);

  if (staff_token && org) {
    if (user) {
      const inviteOutcome = await applyStaffInviteForUser({
        userId: user.id,
        staffToken: staff_token,
        orgUsername: org,
      });

      redirect(buildStaffInviteRedirectPath(inviteOutcome));
    }
  }

  // Imported profile fields belong to the verified recipient. The acceptance
  // action can fill missing fields after the email check and successful join.
  return (
    <SignupClient
      redirectPath={destination}
      staffToken={staff_token}
      orgUsername={staff_token ? org : undefined}
      prefilledEmail={email}
    />
  );
}
