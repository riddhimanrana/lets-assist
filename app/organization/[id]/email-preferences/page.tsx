import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { createClient } from "@/lib/supabase/server";
import { loadPreferences } from "@/app/account/notifications/preference-store";
import { PageHeader } from "@/components/layout/PageHeader";
import { getPublicOrganizationForRender } from "../server/public-organization-read";
import { getMyOutreachPreference } from "../outreach/actions";
import { outreachData } from "../outreach/outreach-form";
import { EventEmailPreference } from "./EventEmailPreference";

export const metadata: Metadata = {
  // Native form navigation needs a same-origin Origin header before hydration.
  referrer: "same-origin",
  title: "Event email preferences",
  robots: { index: false },
};
export default async function EventEmailPreferencesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const path = `/organization/${encodeURIComponent(id)}`;
  const { user } = await getAuthUser({ sensitive: true, checkMfa: true });
  if (!user)
    redirect(
      `/login?redirect=${encodeURIComponent(path + "/email-preferences")}`,
    );
  const org = await getPublicOrganizationForRender(id, "local");
  if (!org) notFound();
  const [result, settings] = await Promise.all([
    getMyOutreachPreference(
      outreachData(org.id, {
        expectedAccountId: user.id,
        expectedEmail: user.email ?? "",
      }),
    ),
    createClient()
      .then((client) => loadPreferences(client, user.id))
      .catch(() => undefined),
  ]);
  const paused =
    settings === undefined
      ? null
      : [
          ...(settings?.email_notifications === false ? ["Email updates"] : []),
          ...(settings?.project_updates === false ? ["Project updates"] : []),
        ];
  return (
    <div className="mx-auto grid w-full max-w-2xl gap-6 px-4 py-8">
      <PageHeader
        title="Event email preferences"
        breadcrumb={
          <Link
            href={path}
            className="text-muted-foreground text-sm hover:underline"
          >
            {org.name}
          </Link>
        }
      />
      {result.ok ? (
        <EventEmailPreference
          key={user.id + ":" + org.id}
          accountId={user.id}
          address={user.email ?? ""}
          paused={paused}
          organizationId={org.id}
          organizationName={org.name}
          initial={{ ...result.data, requestId: crypto.randomUUID() }}
        />
      ) : (
        <p role="alert">{result.error}</p>
      )}
    </div>
  );
}
