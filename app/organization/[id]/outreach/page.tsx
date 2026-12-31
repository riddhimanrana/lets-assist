import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { parseSendingRate } from "./sending-estimate";
import { ArrowLeft } from "lucide-react";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { createClient } from "@/lib/supabase/server";
import { hasActiveOrganizationAdminMembership } from "@/lib/organization/active-membership";
import { PageHeader } from "@/components/layout/PageHeader";
import { getPublicOrganizationForRender } from "../server/public-organization-read";
import { listOutreachProjects } from "./actions";
import { outreachData } from "./outreach-form";
import { OutreachWorkspace } from "./OutreachWorkspace";
import { projectEmailAudiences } from "@/lib/projects/outreach";

export const metadata = { title: "Email outreach", robots: { index: false } };
export default async function OrganizationOutreachPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    project?: string | string[];
    audience?: string | string[];
  }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const path = `/organization/${encodeURIComponent(id)}`;
  const { user } = await getAuthUser({ sensitive: true });
  if (!user) {
    const requested = new URLSearchParams();
    if (typeof query.project === "string")
      requested.set("project", query.project);
    for (const a of projectEmailAudiences(query.audience))
      requested.append("audience", a);
    redirect(
      `/login?redirect=${encodeURIComponent(path + "/outreach?" + requested)}`,
    );
  }
  const org = await getPublicOrganizationForRender(id, "local");
  if (!org) notFound();
  if (
    !(await hasActiveOrganizationAdminMembership(
      await createClient(),
      org.id,
      user.id,
    ))
  )
    redirect(path);
  const selected =
    typeof query.project === "string"
      ? await listOutreachProjects(
          outreachData(org.id, { projectId: query.project }),
        )
      : null;
  const selectedProject = selected?.ok ? selected.data.projects[0] : undefined;
  return (
    <div className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <PageHeader
        title="Email outreach"
        description={org.name}
        breadcrumb={
          <Link
            className="text-muted-foreground inline-flex items-center gap-1.5 text-sm hover:underline"
            href={`${path}?tab=reports`}
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Organization dashboard
          </Link>
        }
      />
      {process.env.ORGANIZATION_OUTREACH_WORKER_ENABLED !== "true" && (
        <p role="status" className="rounded-lg border p-3 text-sm">
          Email dispatch is paused. Confirmed announcements will stay queued
          until dispatch resumes.
        </p>
      )}
      {selected && !selectedProject && (
        <p role="alert">
          {selected.ok
            ? "This project is unavailable for outreach. Choose an event that is open for signups."
            : selected.error}
        </p>
      )}
      <OutreachWorkspace
        key={org.id + (selectedProject?.id || "")}
        centsPerThousand={parseSendingRate(
          process.env.OUTREACH_ESTIMATE_USD_CENTS_PER_1000_EMAILS,
        )}
        organizationId={org.id}
        initialProject={selectedProject}
        initialAudiences={projectEmailAudiences(query.audience ?? "members")}
      />
    </div>
  );
}
