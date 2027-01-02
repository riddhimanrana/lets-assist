import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { isRetryableSupabaseAuthError } from "@/lib/supabase/auth-errors";
import { OrganizationLoadError } from "../OrganizationLoadError";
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
  const { user, error: authError } = await getAuthUser({ sensitive: true });
  if (isRetryableSupabaseAuthError(authError)) return <OrganizationLoadError />;
  if (!user)
    redirect(
      `/login?redirect=${encodeURIComponent(path + "/email-preferences")}`,
    );
  const { data: org, error } = await getPublicOrganizationForRender(
    id,
    "local",
  );
  if (error) return <OrganizationLoadError />;
  if (!org) notFound();
  const result = await getMyOutreachPreference(outreachData(org.id));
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
          key={org.id}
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
