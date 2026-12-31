import { publicMetadata } from "@/lib/i18n/public-metadata";
import { authCopy } from "@/lib/i18n/auth";
import { parseLocale } from "@/lib/i18n/locale";
import { redirect } from "next/navigation";
import { Metadata } from "next";
import SignupClient from "./SignupClient";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { applyStaffInviteForUser } from "@/lib/organization/staff-invite";
import { buildStaffInviteRedirectPath } from "@/lib/organization/staff-invite-outcome";
import { authContinuation } from "@/lib/organization/invitation-preview";

// The document language depends on this request's query string.
export const dynamic = "force-dynamic";

export async function generateMetadata({
  searchParams,
}: SignupPageProps): Promise<Metadata> {
  const params = await searchParams;
  const locale = parseLocale(params.lang);
  const copy = authCopy[locale];
  const metadata = publicMetadata(
    "/signup",
    copy.createTitle,
    copy.signupIntro,
    locale,
  );
  return {
    ...metadata,
    ...(Object.keys(params).some((key) => key !== "lang")
      ? { robots: { index: false, follow: false } }
      : {}),
  };
}

interface SignupPageProps {
  searchParams: Promise<{
    lang?: string | string[];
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
  const locale = parseLocale(params.lang);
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
      locale={locale}
      redirectPath={destination}
      staffToken={staff_token}
      orgUsername={staff_token ? org : undefined}
      prefilledEmail={email}
    />
  );
}
