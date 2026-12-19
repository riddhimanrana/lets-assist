import { redirect } from "next/navigation";
import { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import LoginClient from "./LoginClient";
import { continueSavedStaffInvitation } from "./actions";
import { Button } from "@/components/ui/button";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { resolveAccountEntry, type EntryQuery } from "@/lib/auth/account-entry";
import { accountEntryEmail } from "@/lib/organization/invitation-preview";
import { savedStaffInviteOrganization } from "@/lib/organization/staff-invite-outcome";
import { resolvePostAuthRedirectPath } from "@/lib/auth/mfa";
import { DEV_PREVIEW_SOURCE_COOKIE } from "@/lib/supabase/preview-source";

export const metadata: Metadata = {
  title: "Login",
  referrer: "same-origin",
  description:
    "Log in to your Let's Assist account and start connecting with volunteer opportunities.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<EntryQuery>;
}) {
  const query = await searchParams;
  const entry = resolveAccountEntry(query);
  const defaultRedirectPath = resolvePostAuthRedirectPath(entry.redirectPath);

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

  if (user && entry.invitation) redirect(defaultRedirectPath);

  if (user) {
    const savedOrg = savedStaffInviteOrganization(user.user_metadata);
    if (!requiresMfa && savedOrg) {
      return (
        <section className="mx-auto grid max-w-md gap-5 px-4 py-14">
          {/* Native form submissions need the page origin for Next's action check. */}
          <meta name="referrer" content="same-origin" />
          <h1 className="text-2xl font-semibold">Saved staff invitation</h1>
          <p>You have a staff invitation for {savedOrg}.</p>
          <form
            action={continueSavedStaffInvitation.bind(
              null,
              user.id,
              savedOrg,
              defaultRedirectPath,
            )}
          >
            <Button type="submit">Continue with saved staff invitation</Button>
          </form>
          <Link className="underline" href={defaultRedirectPath}>
            Skip for now
          </Link>
        </section>
      );
    }
    redirect(defaultRedirectPath);
  }

  return (
    <LoginClient
      redirectPath={entry.redirectPath}
      prefilledEmail={await accountEntryEmail(entry, query.org)}
      localFixtureMode={process.env.CSF_LOCAL_FIXTURE_MODE === "1"}
    />
  );
}
