"use server";

import "server-only";
import { revalidatePath } from "next/cache";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { createClient } from "@/lib/supabase/server";
import { PROJECT_CLIENT_SELECT } from "@/lib/projects/client-projection";
import { safeConsole } from "@/lib/safe-console";
import { toOrganizationPluginAccessRole } from "@/lib/plugins/access-role";
import {
  getPlatformPlugin,
  hasProjectHook,
} from "@/lib/plugins/platform-registry";
import { runProjectClone } from "@/lib/plugins/lifecycle";
import { resolveOrganizationPlugins } from "@/lib/plugins/resolve-org-plugins";
import {
  validateProjectSchedule,
  validateProjectTimezone,
  validateRecurrenceRule,
} from "@/lib/projects/schedule-validation";
import { canUserManageProject } from "./access-helpers";

/** Raised by the database when a project links a file a deletion has claimed. */
const CLONE_ASSET_FENCE_MESSAGES: readonly string[] = [
  "project_asset_unavailable",
  "project_deletion_in_progress",
];

export async function cloneProject(projectId: string) {
  "use server";
  const supabase = await createClient();
  const user = await verifiedActionUser();
  if (!user) return { error: "You must be logged in to clone a project" };

  const { data: source, error: fetchError } = await supabase
    .from("projects")
    .select(PROJECT_CLIENT_SELECT)
    .eq("id", projectId)
    .single();

  if (fetchError || !source || source.id !== projectId)
    return { error: "Project not found" };

  const hasPermission = await canUserManageProject(supabase, source, user.id);

  if (!hasPermission) {
    return { error: "You don't have permission to clone this project" };
  }

  const scheduleResult = validateProjectSchedule(
    source.event_type,
    source.schedule,
  );
  if (!scheduleResult.ok) {
    return { error: `Cannot clone invalid schedule: ${scheduleResult.error}` };
  }

  const projectTimezone = source.project_timezone;
  const timezoneResult = validateProjectTimezone(projectTimezone);
  if (!timezoneResult.ok) {
    return {
      error: `Cannot clone invalid project timezone: ${timezoneResult.error}`,
    };
  }

  let recurrenceRule = null;
  if (source.recurrence_rule !== null) {
    const ruleResult = validateRecurrenceRule(source.recurrence_rule);
    if (!ruleResult.ok) {
      return {
        error: `Cannot clone invalid recurrence rule: ${ruleResult.error}`,
      };
    }
    recurrenceRule = ruleResult.rule;
  }

  // A clone is a new project identity. Only reviewed user-facing configuration
  // is copied; row identity, workflow/review state, publication state, calendar
  // bindings, and recurrence lineage are deliberately rebuilt or cleared.
  const newProjectData = {
    title: `${source.title} (Copy)`,
    description: source.description,
    location: source.location,
    location_data: source.location_data,
    event_type: source.event_type,
    schedule: scheduleResult.schedule,
    verification_method: source.verification_method,
    require_login: source.require_login,
    enable_volunteer_comments: source.enable_volunteer_comments,
    show_attendees_publicly: source.show_attendees_publicly,
    waiver_required: source.waiver_required,
    waiver_allow_upload: source.waiver_allow_upload,
    waiver_disable_esignature: source.waiver_disable_esignature,
    cover_image_url: source.cover_image_url,
    documents: source.documents,
    organization_id: source.organization_id,
    visibility: source.visibility,
    can_be_managed_by_staff: source.can_be_managed_by_staff,
    project_timezone: projectTimezone,
    restrict_to_org_domains: source.restrict_to_org_domains,
    signup_form_schema: source.signup_form_schema,
    recurrence_rule: recurrenceRule,
    recurrence_parent_id: null,
    recurrence_sequence: null,
    recurrence_occurrence_date: null,
    creator_id: user.id,
    status: "draft",
    workflow_status: "draft",
  };

  const { data: newProject, error: insertError } = await supabase
    .from("projects")
    .insert(newProjectData)
    .select("id")
    .single();

  if (insertError) {
    // The database refuses a copy that would link a file already claimed by a
    // deletion of the source project, so a clone never points at a file that
    // is about to disappear.
    if (
      insertError.code === "23514" &&
      CLONE_ASSET_FENCE_MESSAGES.includes(insertError.message)
    ) {
      return {
        error:
          "A file on this project is being removed, so it cannot be copied right now.",
      };
    }
    safeConsole.error("Could not create a project draft.", {
      code: insertError.code,
    });
    return {
      error: "Couldn’t create the copy. Check Drafts before trying again.",
    };
  }
  if (!newProject?.id || newProject.id === projectId) {
    return {
      error: "Couldn’t confirm the copy. Check Drafts before trying again.",
    };
  }

  if (source.organization_id && hasProjectHook("onProjectClone")) {
    try {
      const { data: orgMember } = await supabase
        .from("organization_members")
        .select("role")
        .eq("organization_id", source.organization_id)
        .eq("user_id", user.id)
        .eq("status", "active")
        .maybeSingle();

      const viewerRole = toOrganizationPluginAccessRole(orgMember?.role);
      const installedPlugins = await resolveOrganizationPlugins({
        organizationId: source.organization_id,
        userRole: viewerRole,
        viewerUserId: user.id,
      });

      for (const resolved of installedPlugins) {
        const definition = getPlatformPlugin(resolved.key);
        if (definition && definition.lifecycle?.onProjectClone) {
          await runProjectClone(definition, {
            organization: {
              id: source.organization_id,
              role: viewerRole ?? "member",
            },
            actor: { id: user.id, type: "user" },
            sourceProjectId: projectId,
            newProjectId: newProject.id,
          });
        }
      }
    } catch (pluginError) {
      safeConsole.error("Error triggering plugin clone hooks:", pluginError);
      // Don't fail the whole clone if plugins fail
    }
  }

  revalidatePath(`/projects/${newProject.id}`);
  if (source.organization_id) {
    revalidatePath(`/organization/${source.organization_id}`);
  }
  revalidatePath("/projects");
  revalidatePath("/projects/drafts");
  revalidatePath("/home");

  return { success: true, newProjectId: newProject.id };
}
