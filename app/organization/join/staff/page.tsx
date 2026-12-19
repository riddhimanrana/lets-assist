import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { buttonVariants } from "@/components/ui/button-variants";
import { Button } from "@/components/ui/button";
import { buildMfaRedirectPath } from "@/lib/auth/mfa";
import {
  accountSwitchHref,
  staffInvitationPath,
  staffReviewPath,
} from "@/lib/auth/account-entry";
import { hasActiveOrganizationAdminMembership } from "@/lib/organization/active-membership";
import {
  isOrganizationEnrollmentPaused,
  ENROLLMENT_PAUSED_MESSAGE,
} from "@/lib/organization/enrollment-admission";
import { getAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { InviteShell } from "../InviteCard";
import { acceptStaffInvitation } from "./actions";

export const metadata: Metadata = {
  title: "Staff invitation",
  description:
    "Review an invitation to help manage an organization on Let's Assist.",
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

function Message({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <InviteShell>
      <section className="grid w-full min-w-0 max-w-md gap-4 rounded-2xl border bg-card p-6 text-card-foreground [overflow-wrap:anywhere]">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {children}
      </section>
    </InviteShell>
  );
}

function Unavailable() {
  return (
    <Message title="Staff invitation unavailable">
      <p>
        This link may have expired or been revoked. Ask an organization
        administrator for a new staff link.
      </p>
      <Link href="/organization" className="underline underline-offset-4">
        View organizations
      </Link>
    </Message>
  );
}

export default async function StaffReviewPage({
  searchParams,
}: {
  searchParams: Promise<{
    token?: string | string[];
    org?: string | string[];
    retry?: string | string[];
  }>;
}) {
  const { token, org, retry } = await searchParams;
  const review = staffInvitationPath(token, org);
  if (
    review === staffReviewPath ||
    typeof token !== "string" ||
    typeof org !== "string"
  )
    return <Unavailable />;
  const {
    user,
    requiresMfa,
    error: authError,
  } = await getAuthUser({ sensitive: true, checkMfa: true });
  if (requiresMfa) redirect(buildMfaRedirectPath(review));
  if (authError || !user)
    return (
      <Message title="Staff invitation">
        <p>
          Sign in to see the organization and decide whether to accept staff
          access.
        </p>
        <Link
          className={buttonVariants()}
          prefetch={false}
          href={accountSwitchHref("/login", review)}
        >
          Sign in to review
        </Link>
        <Link
          className={buttonVariants({ variant: "outline" })}
          prefetch={false}
          href={accountSwitchHref("/signup", review)}
        >
          Create account
        </Link>
      </Message>
    );
  if (isOrganizationEnrollmentPaused())
    return (
      <Message title="Staff invitation">
        <p>{ENROLLMENT_PAUSED_MESSAGE}</p>
        <Link className="underline" href="/home">
          Return home
        </Link>
      </Message>
    );

  // A valid bearer and a signed-in account are both required before the
  // organization can be named. Never forward the issuer or a reusable link to a client component.
  const admin = getAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("id,name,username,staff_join_token_issued_by")
    .eq("username", org)
    .eq("staff_join_token", token)
    .gt("staff_join_token_expires_at", new Date().toISOString())
    .maybeSingle();
  if (error)
    return (
      <Message title="Couldn’t load the invitation">
        <p>We couldn’t check this link. Your access hasn’t changed.</p>
        <Link className="underline" prefetch={false} href={review}>
          Try again
        </Link>
      </Message>
    );
  if (
    !data?.staff_join_token_issued_by ||
    !(await hasActiveOrganizationAdminMembership(
      admin,
      data.id,
      data.staff_join_token_issued_by,
    ))
  )
    return <Unavailable />;
  return (
    <Message title={`Join ${data.name} as staff?`}>
      <p className="text-sm text-muted-foreground">
        @{data.username} · Signed in{user.email ? ` as ${user.email}` : ""}
      </p>
      <p>
        Staff can help manage projects and verify volunteer hours. Only accept
        if you recognize this organization and were invited to help.
      </p>
      {retry === "1" && (
        <p role="alert">
          We couldn’t confirm your staff access. Check your organizations or try
          again.
        </p>
      )}
      <form action={acceptStaffInvitation.bind(null, user.id, token, org)}>
        <Button type="submit" className="w-full">
          Accept staff invitation
        </Button>
      </form>
      <Link className={buttonVariants({ variant: "outline" })} href="/home">
        Skip for now
      </Link>
    </Message>
  );
}
