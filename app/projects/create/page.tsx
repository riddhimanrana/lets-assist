import { Metadata } from "next";
import ProjectCreator from "./ProjectCreator";
import {
  getPlatformPlugin,
  hasProjectSteps,
} from "@/lib/plugins/platform-registry";
import { resolveOrganizationPluginBehaviorHook } from "@/lib/plugins/resolve-plugin-behaviors";
import { createClient } from "@/lib/supabase/server";
import { getProjectCreatorProfileById } from "@/lib/profile/public";
import { toOrganizationPluginAccessRole } from "@/lib/plugins/access-role";
import { notFound, redirect } from "next/navigation";
import type { EventFormState } from "@/hooks/use-event-form";
import type { ProjectCreateAdditionalStep } from "@/types/plugin";
import { headers } from "next/headers";
import { projectCreationSessionId } from "@/lib/projects/creation-session";

// Define a type for the combobox options
interface OrganizationOption {
  id: string;
  name: string;
  logo_url?: string | null;
  role: string;
  allowed_email_domains?: string[] | null;
}

type MembershipRow = {
  organization_id: string;
  role: string;
  organizations?:
    | {
        name: string;
        logo_url?: string | null;
        allowed_email_domains?: string[] | null;
      }
    | {
        name: string;
        logo_url?: string | null;
        allowed_email_domains?: string[] | null;
      }[]
    | null;
};

type DraftPreview = {
  id: string;
  title: string | null;
  location: string | null;
  event_type: EventFormState["eventType"] | null;
  schedule: EventFormState["schedule"] | null;
};

export const metadata: Metadata = {
  title: "Create Project",
  description:
    "Start a new volunteering project on Let's Assist and connect with volunteers to make a difference in your community.",
};

export default async function CreateProjectPage({
  searchParams,
}: {
  searchParams: Promise<{ org?: string; draft?: string; creation?: string }>;
}) {
  // Defensive: if this route is accidentally served on the Supabase API custom domain,
  // redirect back to the primary site domain where Next routes are hosted.
  const host = (await headers()).get("host") || "";
  if (host === "api.lets-assist.com" || host.endsWith(".api.lets-assist.com")) {
    return redirect("https://lets-assist.com/projects/create");
  }

  const supabase = await createClient();

  // Authentication check on the server
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return redirect("/login?redirect=/projects/create");
  }

  const search = await searchParams;
  const draftId = search.draft;
  const creationSessionId = projectCreationSessionId(search.creation);
  // Resolve independent reads in one wave. Only the requested draft needs
  // form details, attachments, waiver configuration and private step data.
  const [profile, trust, memberships, drafts, selected] = await Promise.all([
    getProjectCreatorProfileById(user.id),
    supabase.rpc("is_trusted_member", { p_user: user.id }),
    supabase
      .from("organization_members")
      .select(
        "organization_id,role,organizations(name,logo_url,allowed_email_domains)",
      )
      .eq("user_id", user.id)
      .eq("status", "active")
      .in("role", ["admin", "staff"]),
    supabase
      .from("project_drafts")
      .select(
        "id,title,location:draft_data->basicInfo->>location,event_type:draft_data->>eventType,schedule:draft_data->schedule",
      )
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false }),
    draftId
      ? supabase
          .from("project_drafts")
          .select("id,draft_data")
          .eq("id", draftId)
          .eq("user_id", user.id)
          .maybeSingle()
      : null,
  ]);
  if (
    profile.error ||
    trust.error ||
    memberships.error ||
    drafts.error ||
    selected?.error
  )
    throw new Error("Could not load the project editor.");
  if (draftId && !selected?.data) notFound();

  const userProfile = profile.data;
  const canUsePublicVisibility = trust.data === true;
  const loadedDraft = selected?.data?.draft_data as
    Partial<EventFormState> | undefined;
  const loadedDraftId = selected?.data?.id ?? null;
  const orgOptions: OrganizationOption[] = [
    {
      id: "personal",
      name: "Personal Project",
      logo_url: userProfile?.avatar_url || null,
      role: "creator",
    },
  ];
  for (const row of (memberships.data ?? []) as MembershipRow[]) {
    const org = Array.isArray(row.organizations)
      ? row.organizations[0]
      : row.organizations;
    orgOptions.push({
      id: row.organization_id,
      role: row.role,
      name: org?.name ?? "Organization",
      logo_url: org?.logo_url ?? null,
      allowed_email_domains: org?.allowed_email_domains ?? null,
    });
  }
  // A saved draft takes precedence over the URL. A stale assignment must
  // never silently publish as personal or as an unrelated organization.
  const requestedOrg = draftId
    ? loadedDraft?.basicInfo?.organizationId
    : search.org;
  const selectedOrg = orgOptions.find(
    (org) => org.id === requestedOrg && org.id !== "personal",
  );
  const initialOrgId = selectedOrg?.id;
  let pluginSteps: ProjectCreateAdditionalStep[] = [];
  if (selectedOrg && hasProjectSteps()) {
    const contributions = await resolveOrganizationPluginBehaviorHook(
      {
        organizationId: selectedOrg.id,
        hook: "project.create.additional_steps",
        viewerRole: toOrganizationPluginAccessRole(selectedOrg.role),
        viewerUserId: user.id,
      },
      getPlatformPlugin,
    );
    pluginSteps = contributions.flatMap((c) => c.behavior || []);
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
      <ProjectCreator
        key={creationSessionId}
        creationSessionId={creationSessionId}
        initialOrgId={initialOrgId}
        initialOrgOptions={orgOptions}
        canUsePublicVisibility={canUsePublicVisibility}
        initialDraftData={loadedDraft ?? undefined}
        initialDraftId={loadedDraftId}
        pluginSteps={pluginSteps}
        drafts={((drafts.data ?? []) as DraftPreview[]).map((d) => ({
          id: d.id,
          title: d.title || "Untitled Draft",
          location: d.location || "",
          event_type: d.event_type || "oneTime",
          schedule: d.schedule ?? null,
        }))}
      />
    </div>
  );
}
