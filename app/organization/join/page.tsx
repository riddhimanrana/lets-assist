import type { Metadata } from "next";
import Link from "next/link";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { buttonVariants } from "@/components/ui/button-variants";
import { safeConsole } from "@/lib/safe-console";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { normalizeJoinCode } from "@/lib/organization/join-code";
import { InviteCard, InviteShell } from "./InviteCard";
import JoinSignInCard from "./JoinSignInCard";
import JoinConfirmation from "./JoinConfirmation";
import { JoinCodeForm } from "./JoinCodeForm";

export const metadata: Metadata = {
  title: "Join an organization",
  description: "Review an organization before joining on Let's Assist",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

interface Props {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

function CodeEntry({ error }: { error?: string }) {
  return (
    <InviteShell>
      <InviteCard
        title="Join an organization"
        description="Enter the six digits from your organizer or paste their join link."
        footer={
          <Link
            className={buttonVariants({ variant: "ghost" })}
            href="/organization"
          >
            Browse organizations
          </Link>
        }
      >
        <JoinCodeForm initialError={error} />
      </InviteCard>
    </InviteShell>
  );
}

function readFailure(code?: string) {
  // Database messages can include the bearer code. Log only the error class.
  safeConsole.error("Error looking up organization join code.", { code });
  return (
    <InviteShell>
      <div className="w-full max-w-sm">
        <ReadLoadError title="We couldn't check this join link" />
      </div>
    </InviteShell>
  );
}

export default async function JoinOrganizationPage({ searchParams }: Props) {
  const search = await searchParams;
  const code = normalizeJoinCode(search.code);
  if (!code || Array.isArray(search.org)) {
    return (
      <CodeEntry
        error={
          search.code === undefined
            ? undefined
            : "This link is incomplete or invalid. Enter a six-digit organization code."
        }
      />
    );
  }

  const admin = getAdminClient();
  const supabase = await createClient();
  const [auth, lookup] = await Promise.all([
    supabase.auth.getUser(),
    admin
      .from("organizations")
      .select("id, name, username, logo_url")
      .eq("join_code", code)
      .maybeSingle(),
  ]);
  if (lookup.error) return readFailure(lookup.error.code);
  const organization = lookup.data;
  if (
    !organization ||
    (search.org !== undefined && organization.id !== search.org)
  ) {
    return (
      <CodeEntry error="This code does not match a current invitation. Ask your organizer for the latest code." />
    );
  }
  const user = auth.data.user;
  if (!user) {
    return (
      <InviteShell>
        <JoinSignInCard organization={organization} joinCode={code} />
      </InviteShell>
    );
  }
  const membership = await supabase
    .from("organization_members")
    .select("status")
    .eq("organization_id", organization.id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membership.error) return readFailure(membership.error.code);
  return (
    <InviteShell>
      <JoinConfirmation
        key={organization.id + user.id}
        code={code}
        userId={user.id}
        email={user.email}
        membershipStatus={membership.data?.status ?? null}
        organization={organization}
      />
    </InviteShell>
  );
}
