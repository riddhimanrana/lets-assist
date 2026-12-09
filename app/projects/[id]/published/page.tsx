import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { hasActiveOrganizationAdminMembership } from "@/lib/organization/active-membership";
import { projectEmailAudiences } from "@/lib/projects/outreach";
import { createClient } from "@/lib/supabase/server";
import { PublishedProjectEmail } from "./PublishedProjectEmail";

export const metadata: Metadata = {
  title: "Project published",
  robots: { index: false, follow: false },
};

export default async function PublishedProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ org?: string; audience?: string | string[] }>;
}) {
  const { id } = await params;
  const projectHref = `/projects/${encodeURIComponent(id)}`;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(projectHref);

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, organization_id")
    .eq("id", id)
    .eq("workflow_status", "published")
    .maybeSingle();
  if (!project?.organization_id) redirect(projectHref);
  if (
    !(await hasActiveOrganizationAdminMembership(
      supabase,
      project.organization_id,
      user.id,
    ))
  ) {
    redirect(projectHref);
  }
  const { org, audience } = await searchParams;
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <PageHeader title="Project published" description={project.title} />
      <PublishedProjectEmail
        projectId={project.id}
        organizationId={project.organization_id}
        initialAudiences={
          org === project.organization_id ? projectEmailAudiences(audience) : []
        }
      />
    </div>
  );
}
