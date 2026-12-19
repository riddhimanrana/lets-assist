"use server";

import "server-only";

import { revalidatePath } from "next/cache";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { safeConsole } from "@/lib/safe-console";
import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  createProjectForUser,
  type CreateBasicProjectResult,
} from "./create-for-user";

export type { CreateBasicProjectResult } from "./create-for-user";

export async function createBasicProject(
  input: unknown,
  isDraft = false,
): Promise<CreateBasicProjectResult> {
  "use server";
  const user = await verifiedActionUser();
  if (!user) return { error: "You must be logged in to create a project" };
  return createProjectForUser(await createClient(), user, input, isDraft);
}

const WAIVER_PUBLICATION_MESSAGES: Record<string, string> = {
  project_not_found: "Project not found.",
  forbidden: "You don't have permission to publish this project.",
  not_waiver_project: "This project does not require a waiver.",
  invalid_state: "This project can no longer be published from the creator.",
  missing_waiver_source:
    "The waiver PDF has not finished uploading yet. Please retry.",
  missing_storage_object:
    "The waiver PDF was not stored successfully. Please upload it again.",
  missing_waiver_definition:
    "Configure the waiver signature placements before publishing.",
  definition_source_mismatch:
    "The waiver configuration does not match the uploaded PDF. Please reconfigure it.",
  definition_missing_signature_field:
    "The waiver configuration needs at least one signature placement.",
  no_signing_mode:
    "Enable e-signatures or print-and-upload so volunteers can sign the waiver.",
  invalid_input: "Project not found.",
};

/**
 * Publishes a staged waiver project once the database can prove its waiver.
 *
 * Retry safe: the check is re-run from scratch on every call, so a lost
 * response or a repeated finalize converges on the same published row instead
 * of creating a second one.
 */
export async function publishWaiverStagedProject(
  projectId: string,
): Promise<{ success?: boolean; alreadyPublished?: boolean; error?: string }> {
  "use server";
  try {
    const user = await verifiedActionUser();
    if (!user) {
      return { error: "You must be logged in to publish a project" };
    }

    const admin = getAdminClient();
    const { data, error } = await admin.rpc("publish_waiver_staged_project", {
      p_project_id: projectId,
      p_actor_id: user.id,
    });

    if (error) {
      safeConsole.error("Error publishing staged waiver project:", error);
      return { error: "Failed to publish the project. Please try again." };
    }

    const result =
      (data as { outcome: string; workflow_status: string }[] | null)?.[0] ??
      null;

    if (!result) {
      return { error: "Failed to publish the project. Please try again." };
    }

    if (result.outcome === "published") {
      revalidatePath("/projects");
      revalidatePath(`/projects/${projectId}`);
      return { success: true };
    }

    if (result.outcome === "already_published") {
      revalidatePath(`/projects/${projectId}`);
      return { success: true, alreadyPublished: true };
    }

    return {
      error:
        WAIVER_PUBLICATION_MESSAGES[result.outcome] ??
        "This project cannot be published yet.",
    };
  } catch (error) {
    safeConsole.error("Error in publish staged waiver project action:", error);
    return { error: "An unexpected error occurred. Please try again." };
  }
}
