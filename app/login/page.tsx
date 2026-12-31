import { publicMetadata } from "@/lib/i18n/public-metadata";
import { authCopy } from "@/lib/i18n/auth";
import { parseLocale } from "@/lib/i18n/locale";
import { redirect } from "next/navigation";
import { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import LoginClient from "./LoginClient";
import { continueSavedStaffInvitation } from "./actions";
import { Button } from "@/components/ui/button";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { applyStaffInviteForUser } from "@/lib/organization/staff-invite";
import {
  buildStaffInviteRedirectPath,
  savedStaffInviteOrganization,
} from "@/lib/organization/staff-invite-outcome";
import { resolvePostAuthRedirectPath } from "@/lib/auth/mfa";
import { authContinuation } from "@/lib/organization/invitation-preview";
import { DEV_PREVIEW_SOURCE_COOKIE } from "@/lib/supabase/preview-source";

// The document language depends on this request's query string.
export const dynamic = "force-dynamic";

export async function generateMetadata({
  searchParams,
}: LoginPageProps): Promise<Metadata> {
  const params = await searchParams;
  const locale = parseLocale(params.lang);
  const copy = authCopy[locale];
  const metadata = publicMetadata(
    "/login",
    copy.login,
    copy.loginIntro,
    locale,
  );
  return {
    ...metadata,
    ...(Object.keys(params).some((key) => key !== "lang")
      ? { robots: { index: false, follow: false } }
      : {}),
  };
}

interface LoginPageProps {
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

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const { staff_token, org } = params;
  const locale = parseLocale(params.lang);
  const { destination, invitation, email } = authContinuation(params);
  const defaultRedirectPath = resolvePostAuthRedirectPath(destination);

  // In development: always reset preview mode to "local" on the login page
  // so the cookie can never get stuck on "remote" while logged out.
  if (process.env.NODE_ENV === "development") {
    try {
      (await cookies()).set(DEV_PREVIEW_SOURCE_COOKIE, "local", {
        path: "/",
        maxAge: 60 * 60 * 24 * 30,
        sameSite: "lax",
      });
    } catch {
      // Ignore if cookies aren't writable (static render context)
    }
  }

  const { user, requiresMfa } = await getAuthUser({
    sensitive: true,
    allowMfaPending: true,
  });

  // If user is already logged in with an invite token, redirect to the invite acceptance page
  if (user && invitation) redirect(destination);

  // Existing staff invite handling
  if (user && !(staff_token && org)) {
    const savedOrg = savedStaffInviteOrganization(user.user_metadata);
    if (!requiresMfa && savedOrg) {
      const copy = authCopy[locale];
      return (
        <section className="mx-auto grid max-w-md gap-5 px-4 py-14">
          {/* Native form submissions need the page origin for Next's action check. */}
          <meta name="referrer" content="same-origin" />
          <h1 className="text-2xl font-semibold">{copy.savedInvite}</h1>
          <p>{copy.savedInviteFor(savedOrg)}</p>
          <form
            action={continueSavedStaffInvitation.bind(
              null,
              user.id,
              savedOrg,
              defaultRedirectPath,
            )}
          >
            <Button
              type="submit"
              className="h-auto max-w-full whitespace-normal"
            >
              {copy.continueSavedInvite}
            </Button>
          </form>
          <Link className="underline" href={defaultRedirectPath}>
            {copy.skip}
          </Link>
        </section>
      );
    }
    redirect(defaultRedirectPath);
  }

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

  return (
    <LoginClient
      locale={locale}
      redirectPath={destination}
      staffToken={staff_token}
      orgUsername={staff_token ? org : undefined}
      prefilledEmail={email}
      localFixtureMode={process.env.CSF_LOCAL_FIXTURE_MODE === "1"}
    />
  );
}
