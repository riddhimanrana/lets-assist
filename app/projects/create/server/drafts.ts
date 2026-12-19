"use server";
import { safeConsole } from "@/lib/safe-console";

import "server-only";

import { createClient } from "@/lib/supabase/server";
import { sanitizeRichTextHtml } from "@/lib/security/html.server";
import {
  getWaiverConfigurationError,
  getWaiverPdfRequirementError,
} from "@/lib/projects/waiver-validation";
import { revalidatePath } from "next/cache";
import type { EventFormState } from "@/hooks/use-event-form";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { createProjectForUser } from "./create-for-user";
import { isDuplicateKeyError, normalizeIdempotencyKey } from "./create-support";
import {
  isMissingWaiverDisableEsignatureColumnError,
  normalizeRequireLoginForVerificationMethod,
  sanitizeDraftData,
} from "./shared";
import {
  validateProjectTimezone,
  validateRecurrenceRule,
  type ValidatedRecurrenceRule,
} from "@/lib/projects/schedule-validation";
import {
  buildRecurrenceRuleFromState,
  firstRecurrenceError,
  validateRecurrenceFormState,
} from "@/lib/projects/recurrence";
import { publishSavedDraft } from "./draft-publication";
import {
  checkEditorDraft,
  draftChanged,
  removeDraftVersion,
  validDraftVersion,
} from "./draft-version";

export async function finalizeProject(projectId: string) {
  "use server";
  try {
    // Revalidate the projects list page
    revalidatePath("/projects");
    return { success: true, id: projectId };
  } catch (error) {
    safeConsole.error("Error in finalize project action:", error);
    return { error: "An unexpected error occurred. Please try again." };
  }
}

// Wrapper function that creates the project only - no file handling
export async function createProject(formData: FormData) {
  "use server";
  try {
    const supabase = await createClient();
    const user = await verifiedActionUser();
    if (!user) {
      return { error: "You must be logged in to create a project" };
    }

    // The form posts its state as JSON. It stays untyped until
    // createProjectForUser parses it against the form's own schemas.
    const projectDataStr = formData.get("projectData");
    if (typeof projectDataStr !== "string" || !projectDataStr) {
      return { error: "Missing project data" };
    }
    let projectData: unknown;
    try {
      projectData = JSON.parse(projectDataStr);
    } catch {
      return { error: "The project details could not be read. Try again." };
    }
    if (
      !projectData ||
      typeof projectData !== "object" ||
      Array.isArray(projectData)
    ) {
      return { error: "The project details could not be read. Try again." };
    }
    const sourceResult = await checkEditorDraft(supabase, user.id, formData);
    if (sourceResult) return sourceResult;
    const creationIdempotencyKey = formData.get("creationIdempotencyKey");

    // Create basic project record. The key makes a replayed create resolve to
    // the row the first attempt created instead of inserting another one.
    const basicResult = await createProjectForUser(supabase, user, {
      ...projectData,
      creationIdempotencyKey:
        typeof creationIdempotencyKey === "string"
          ? creationIdempotencyKey
          : undefined,
    });
    if (basicResult.error) return basicResult;

    // Return the project ID - client will handle file uploads separately. A
    // waiver project is staged unpublished, so the caller must finish it.
    return {
      success: true,
      id: basicResult.id,
      requiresWaiverPublication: basicResult.requiresWaiverPublication ?? false,
      reusedExistingAttempt: basicResult.reusedExistingAttempt ?? false,
      ...(basicResult.alreadyPublished ? { alreadyPublished: true } : {}),
    };
  } catch (error) {
    safeConsole.error("Error in create project wrapper:", error);
    return { error: "An unexpected error occurred. Please try again." };
  }
}

// Save project as draft - with relaxed validation
// Auto-save draft to database (creates or updates existing autosave draft)
// Always updates the same "autosave" draft for continuous work
export async function autoSaveDraft(
  projectData: Partial<EventFormState>,
  autosaveDraftId?: string,
  version?: string,
  creationSessionId?: string,
) {
  "use server";
  try {
    const supabase = await createClient();

    const user = await verifiedActionUser();
    if (!user) {
      return {
        error: "You must be logged in to autosave a draft",
        autosaved: false,
      };
    }

    const sanitizedProjectData = sanitizeDraftData(projectData);

    const waiverPdfError = getWaiverPdfRequirementError(sanitizedProjectData);
    if (waiverPdfError) {
      return { error: waiverPdfError, autosaved: false };
    }

    // Extract title for easy reference
    const title = sanitizedProjectData.basicInfo?.title || "Untitled Draft";

    if (autosaveDraftId) {
      if (!validDraftVersion(version))
        return { ...draftChanged, autosaved: false, id: autosaveDraftId };
      const { data: draft, error: updateError } = await supabase
        .from("project_drafts")
        .update({
          title: title,
          draft_data: sanitizedProjectData,
        })
        .eq("id", autosaveDraftId)
        .eq("user_id", user.id)
        .eq("updated_at", version)
        .select("id,updated_at")
        .maybeSingle();

      if (updateError) {
        safeConsole.error("Error updating autosave draft:", updateError);
        return {
          error: "Failed to autosave draft",
          autosaved: false,
          id: autosaveDraftId,
        };
      }

      if (!draft)
        return { ...draftChanged, autosaved: false, id: autosaveDraftId };
      return {
        success: true,
        id: draft.id,
        version: draft.updated_at,
        autosaved: true,
      };
    } else {
      // Keep one publication key even if a pending first save or a lost
      // publish response switches the editor from unsaved to resumed.
      const sessionId = normalizeIdempotencyKey(creationSessionId);
      const { data: draft, error: draftError } = await supabase
        .from("project_drafts")
        .insert({
          ...(sessionId ? { id: sessionId } : {}),
          user_id: user.id,
          title: title,
          draft_data: sanitizedProjectData,
        })
        .select("id,updated_at")
        .single();

      if (draftError) {
        if (sessionId && isDuplicateKeyError(draftError))
          return { ...draftChanged, autosaved: false };
        safeConsole.error("Error creating autosave draft:", draftError);
        return { error: "Failed to autosave draft", autosaved: false };
      }

      return {
        success: true,
        id: draft.id,
        version: draft.updated_at,
        autosaved: true,
      };
    }
  } catch (error) {
    safeConsole.error("Error autosaving draft:", error);
    return { error: "Failed to autosave draft", autosaved: false };
  }
}

// Save project as a new draft file (creates a new draft entry)
export async function saveProjectAsNewDraft(formData: FormData) {
  "use server";
  try {
    const supabase = await createClient();

    const user = await verifiedActionUser();
    if (!user) {
      return { error: "You must be logged in to save a draft" };
    }

    const projectDataStr = formData.get("projectData") as string;
    if (!projectDataStr) return { error: "Missing project data" };
    const projectData = JSON.parse(projectDataStr);
    const sanitizedProjectData = sanitizeDraftData(projectData);

    const waiverPdfError = getWaiverPdfRequirementError(sanitizedProjectData);
    if (waiverPdfError) {
      return { error: waiverPdfError };
    }

    // Extract title for easy reference
    const title = sanitizedProjectData.basicInfo?.title || "Untitled Draft";

    // Always create a new draft entry
    const { data: draft, error: draftError } = await supabase
      .from("project_drafts")
      .insert({
        user_id: user.id,
        title: title,
        draft_data: sanitizedProjectData,
      })
      .select("id,updated_at")
      .single();

    if (draftError) {
      safeConsole.error("Error saving new draft:", draftError);
      return { error: "Failed to save draft" };
    }

    revalidatePath("/projects/drafts");
    revalidatePath("/projects/create");
    return {
      success: true,
      id: draft.id,
      version: draft.updated_at,
      isDraft: true,
    };
  } catch (error) {
    safeConsole.error("Error saving project as new draft:", error);
    return { error: "An unexpected error occurred. Please try again." };
  }
}

export async function saveProjectAsDraft(formData: FormData) {
  "use server";
  try {
    const supabase = await createClient();

    const user = await verifiedActionUser();
    if (!user) {
      return { error: "You must be logged in to save a draft" };
    }

    const projectDataStr = formData.get("projectData") as string;
    if (!projectDataStr) return { error: "Missing project data" };
    const projectData = JSON.parse(projectDataStr);
    const sanitizedProjectData = sanitizeDraftData(projectData);

    const waiverPdfError = getWaiverPdfRequirementError(sanitizedProjectData);
    if (waiverPdfError) {
      return { error: waiverPdfError };
    }

    // Extract title for easy reference
    const title = sanitizedProjectData.basicInfo?.title || "Untitled Draft";

    // Save as JSON in project_drafts table
    const { data: draft, error: draftError } = await supabase
      .from("project_drafts")
      .insert({
        user_id: user.id,
        title: title,
        draft_data: sanitizedProjectData,
      })
      .select("id,updated_at")
      .single();

    if (draftError) {
      safeConsole.error("Error saving draft:", draftError);
      return { error: "Failed to save draft" };
    }

    revalidatePath("/projects/drafts");
    revalidatePath("/projects/create");
    return {
      success: true,
      id: draft.id,
      version: draft.updated_at,
      isDraft: true,
    };
  } catch (error) {
    safeConsole.error("Error saving project as draft:", error);
    return { error: "An unexpected error occurred. Please try again." };
  }
}

// Publish a draft project and delete the draft after successful creation
export async function publishDraft(draftId: string, version?: string) {
  "use server";
  const supabase = await createClient();

  const user = await verifiedActionUser();
  if (!user) {
    return { error: "You must be logged in to publish a project" };
  }

  // Publication and its retry convergence live in draft-publication.ts.
  return publishSavedDraft(supabase, user, draftId, version);
}

// Update an existing draft project
export async function updateDraft(
  projectId: string,
  projectData: Partial<EventFormState>,
) {
  "use server";
  const supabase = await createClient();

  const user = await verifiedActionUser();
  if (!user) {
    return { error: "You must be logged in to update a draft" };
  }

  // Verify the user owns this draft
  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select("id, creator_id, workflow_status, visibility")
    .eq("id", projectId)
    .single();

  if (projectError || !project) {
    return { error: "Project not found" };
  }

  if (project.creator_id !== user.id) {
    return { error: "You don't have permission to edit this project" };
  }

  if (project.workflow_status !== "draft") {
    return { error: "This project is not a draft" };
  }

  if (
    !projectData.basicInfo ||
    !projectData.eventType ||
    !projectData.schedule?.[projectData.eventType]
  ) {
    return { error: "Incomplete project data for draft update" };
  }

  const waiverConfigurationError = getWaiverConfigurationError(projectData);
  if (waiverConfigurationError) {
    return { error: waiverConfigurationError };
  }

  const targetVisibility =
    projectData.visibility || project.visibility || "unlisted";

  if (targetVisibility === "public") {
    const { data: isTrustedMember } = await supabase.rpc("is_trusted_member", {
      p_user: user.id,
    });

    if (isTrustedMember !== true) {
      const { data: tmApp } = await supabase
        .from("trusted_member")
        .select("status")
        .or(`id.eq.${user.id},user_id.eq.${user.id}`)
        .maybeSingle();

      if (tmApp?.status !== true) {
        return {
          error:
            "Only Trusted Members can set project visibility to Public. Keep this draft Unlisted or Organization-only, or apply at /trusted-member.",
        };
      }
    }
  }

  // Validate project_timezone server-side.
  const rawTimezone =
    projectData.basicInfo.projectTimezone || "America/Los_Angeles";
  const timezoneResult = validateProjectTimezone(rawTimezone);
  if (!timezoneResult.ok) {
    return { error: `Invalid project timezone: ${timezoneResult.error}` };
  }

  // Build and validate recurrence rule if enabled. Only the fields that apply
  // to the chosen frequency and end type are sent.
  let recurrenceRule: ValidatedRecurrenceRule | null = null;
  if (projectData.recurrence?.enabled) {
    const recurrenceError = firstRecurrenceError(
      validateRecurrenceFormState(projectData.recurrence, {
        eventType: projectData.eventType,
      }),
    );
    if (recurrenceError) {
      return { error: recurrenceError };
    }
    const ruleResult = validateRecurrenceRule(
      buildRecurrenceRuleFromState(projectData.recurrence),
    );
    if (!ruleResult.ok) {
      return { error: `Invalid recurrence rule: ${ruleResult.error}` };
    }
    recurrenceRule = ruleResult.rule;
  }

  // Update the draft
  const baseUpdatePayload = {
    title: projectData.basicInfo.title,
    location: projectData.basicInfo.location,
    location_data: projectData.basicInfo.locationData,
    description: sanitizeRichTextHtml(projectData.basicInfo.description),
    event_type: projectData.eventType,
    schedule: projectData.schedule,
    verification_method: projectData.verificationMethod,
    require_login: normalizeRequireLoginForVerificationMethod(
      projectData.verificationMethod,
      projectData.requireLogin ?? true,
    ),
    enable_volunteer_comments: projectData.enableVolunteerComments || false,
    show_attendees_publicly: projectData.showAttendeesPublicly || false,
    waiver_required: projectData.waiverRequired || false,
    waiver_allow_upload: projectData.waiverAllowUpload ?? true,
    visibility: targetVisibility,
    project_timezone: rawTimezone,
    restrict_to_org_domains: projectData.restrictToOrgDomains || false,
    recurrence_rule: recurrenceRule,
  };

  let { error: updateError } = await supabase
    .from("projects")
    .update({
      ...baseUpdatePayload,
      waiver_disable_esignature: projectData.waiverDisableEsignature ?? false,
    })
    .eq("id", projectId);

  if (updateError && isMissingWaiverDisableEsignatureColumnError(updateError)) {
    ({ error: updateError } = await supabase
      .from("projects")
      .update(baseUpdatePayload)
      .eq("id", projectId));
  }

  if (updateError) {
    safeConsole.error("Error updating draft:", updateError);
    return { error: "Failed to update draft" };
  }

  revalidatePath("/projects/drafts");
  revalidatePath(`/projects/${projectId}`);

  return { success: true, id: projectId };
}

// Delete a draft project
export async function deleteDraft(draftId: string, version?: string) {
  "use server";
  const supabase = await createClient();

  const user = await verifiedActionUser();
  if (!user) {
    return { error: "You must be logged in to delete a draft" };
  }

  const result = await removeDraftVersion(supabase, user.id, draftId, version);
  if ("error" in result) return result;
  revalidatePath("/projects/drafts");
  revalidatePath("/projects/create");

  return { success: true };
}
