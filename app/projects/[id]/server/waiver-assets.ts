"use server";
import { safeConsole } from "@/lib/safe-console";

import "server-only";
import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { waiverFileProblem } from "@/lib/waiver/file-validation";
import {
  ENCRYPTED_WAIVER_PDF_MESSAGE,
  WAIVER_SOURCE_REMOVE_LOCKED_MESSAGE,
  WAIVER_SOURCE_REPLACE_LOCKED_MESSAGE,
  isWaiverSourceLocked,
} from "@/lib/waiver/source-replacement-policy";
import { createHash, randomUUID } from "node:crypto";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { canUserManageProject } from "./access-helpers";
import {
  MAX_WAIVER_UPLOAD_BYTES,
  WAIVER_UPLOAD_BUCKET,
  parseDataUrl,
} from "./shared";

const sourceColumns = [
  "waiver_pdf_storage_path",
  "waiver_pdf_url",
  "waiver_definition_id",
] as const;
async function readManagedWaiver(
  supabase: Awaited<ReturnType<typeof createClient>>,
  projectId: string,
) {
  const { user, error, requiresMfa } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
  });
  if (error || !user || requiresMfa) return null;
  const { data: project, error: readError } = await supabase
    .from("projects")
    .select(
      "id,creator_id,organization_id,can_be_managed_by_staff,waiver_pdf_storage_path,waiver_pdf_url,waiver_definition_id,workflow_status,waiver_required",
    )
    .eq("id", projectId)
    .maybeSingle();
  if (
    readError ||
    project?.id !== projectId ||
    !(await canUserManageProject(supabase, project, user.id))
  )
    return null;
  return project;
}

async function queueIfUnlinked(path: string) {
  try {
    const { error } = await getAdminClient().rpc(
      "enqueue_superseded_waiver_source",
      { p_object_path: path },
    );
    if (error) safeConsole.error("Waiver PDF cleanup was not confirmed.");
  } catch {
    safeConsole.error("Waiver PDF cleanup was not confirmed.");
  }
}

// Upload project waiver PDF
export async function uploadProjectWaiverPdf(
  projectId: string,
  pdfDataUrl: string,
  _fileName: string,
) {
  "use server";
  try {
    const supabase = await createClient();

    const currentProject = await readManagedWaiver(supabase, projectId);
    if (!currentProject)
      return { error: "You don't have permission to modify this project" };
    if (isWaiverSourceLocked(currentProject)) {
      return { error: WAIVER_SOURCE_REPLACE_LOCKED_MESSAGE };
    }

    if (
      typeof pdfDataUrl !== "string" ||
      pdfDataUrl.length > 4 * Math.ceil(MAX_WAIVER_UPLOAD_BYTES / 3) + 64
    )
      return { error: "Choose a valid PDF no larger than 10MB." };

    // Parse and validate the PDF data URL
    const parsed = parseDataUrl(pdfDataUrl);
    if (!parsed) {
      return { error: "Invalid file data" };
    }

    if (parsed.contentType !== "application/pdf") {
      return { error: "Only PDF files are allowed" };
    }

    if (parsed.size > MAX_WAIVER_UPLOAD_BYTES) {
      return { error: "File size must be less than 10MB" };
    }

    // A protected source can never be stamped with signatures later.
    const pdfProblem = await waiverFileProblem(
      parsed.buffer,
      parsed.contentType,
    );
    if (pdfProblem === "encrypted") {
      return { error: ENCRYPTED_WAIVER_PDF_MESSAGE };
    }
    if (pdfProblem)
      return {
        error:
          "The waiver PDF could not be read. Choose a valid PDF and try again.",
      };

    // Never put a supplied filename in a public URL. The random component
    // keeps a replaced or queued source out of future attachments. For a
    // retry, only a byte-for-byte match of the current project source counts.
    const digest = createHash("sha256")
      .update(projectId)
      .update(parsed.buffer)
      .digest("hex")
      .slice(0, 32);
    const directory = "project_waivers/" + projectId + "/";
    const suffix = "_" + digest + ".pdf";
    const bucket = supabase.storage.from(WAIVER_UPLOAD_BUCKET);
    const prior: string | null = currentProject.waiver_pdf_storage_path;
    if (
      prior?.startsWith(directory) &&
      prior.endsWith(suffix) &&
      /^[a-f0-9-]{36}_[a-f0-9]{32}\.pdf$/u.test(
        prior.slice(directory.length),
      ) &&
      currentProject.waiver_pdf_url ===
        bucket.getPublicUrl(prior).data.publicUrl
    ) {
      const { data, error } = await getAdminClient()
        .storage.from(WAIVER_UPLOAD_BUCKET)
        .download(prior);
      if (
        error ||
        !data ||
        data.size !== parsed.size ||
        !parsed.buffer.equals(Buffer.from(await data.arrayBuffer()))
      )
        return {
          error:
            "The saved waiver could not be confirmed. Refresh and try again.",
        };
      return {
        success: true,
        waiverPdfUrl: currentProject.waiver_pdf_url,
        waiverPdfStoragePath: prior,
      };
    }
    const storagePath = directory + randomUUID() + suffix;
    const { data: urlData } = bucket.getPublicUrl(storagePath);
    let confirmed = false;
    try {
      // The signed-in client enforces the current organizer's upload policy.
      const { error: uploadError } = await bucket.upload(
        storagePath,
        parsed.buffer,
        {
          contentType: "application/pdf",
          cacheControl: "3600",
          upsert: false,
        },
      );
      if (uploadError) return { error: "Failed to upload waiver PDF" };
      let write = supabase
        .from("projects")
        .update({
          waiver_pdf_url: urlData.publicUrl,
          waiver_pdf_storage_path: storagePath,
        })
        .eq("id", projectId);
      for (const column of sourceColumns) {
        const expected = currentProject[column] ?? null;
        write =
          expected === null
            ? write.is(column, null)
            : write.eq(column, expected);
      }
      const { data, error } = await write
        .select("id,waiver_pdf_storage_path,waiver_pdf_url")
        .maybeSingle();
      if (
        error ||
        data?.id !== projectId ||
        data.waiver_pdf_storage_path !== storagePath ||
        data.waiver_pdf_url !== urlData.publicUrl
      )
        return {
          error:
            "Could not confirm the waiver PDF. Refresh the project and try again.",
        };
      confirmed = true;
    } finally {
      // Even a reported failure may have committed. Only the existing
      // reference-checked queue may dispose of an unconfirmed upload.
      if (!confirmed) await queueIfUnlinked(storagePath);
    }

    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/edit`);

    return {
      success: true,
      waiverPdfUrl: urlData.publicUrl,
      waiverPdfStoragePath: storagePath,
    };
  } catch (error) {
    safeConsole.error("Error uploading project waiver:", error);
    return { error: "An unexpected error occurred" };
  }
}

// Remove project waiver PDF
export async function removeProjectWaiverPdf(projectId: string) {
  "use server";
  try {
    const supabase = await createClient();

    const project = await readManagedWaiver(supabase, projectId);
    if (!project)
      return { error: "You don't have permission to modify this project" };

    // The database refuses this write on a published, waiver-required project.
    // Refuse here first, with a sentence that says why.
    if (isWaiverSourceLocked(project)) {
      return { error: WAIVER_SOURCE_REMOVE_LOCKED_MESSAGE };
    }

    const previousPath: string | null = project.waiver_pdf_storage_path ?? null;

    // Detach first. The stored PDF is never deleted while the project row
    // still points at it, and the detach is refused if the source or the
    // definition was replaced after the snapshot above was read.
    let detach = supabase.from("projects").update({
      waiver_pdf_url: null,
      waiver_pdf_storage_path: null,
      // Detach the current definition while preserving historical versions.
      waiver_definition_id: null,
    });
    detach = detach.eq("id", projectId);
    for (const column of sourceColumns) {
      const expected = project[column] ?? null;
      detach =
        expected === null
          ? detach.is(column, null)
          : detach.eq(column, expected);
    }
    const { data: detached, error: updateError } = await detach
      .select("id")
      .maybeSingle();

    if (updateError) {
      safeConsole.error("Error removing waiver PDF from project:", updateError);
      return { error: "Failed to remove waiver PDF" };
    }
    if (detached?.id !== projectId) {
      return {
        error:
          "The waiver PDF changed while it was being removed. Reload the page and try again.",
      };
    }

    // The object is never deleted here. It is handed to the durable cleanup
    // queue, whose worker deletes it only if no project, definition, or
    // signature names it at that moment. The project is already detached, so a
    // queueing failure is logged and does not undo or misreport the removal.
    // The same holds when the call itself throws, for example on a transport
    // fault: the detach is committed and the database already queued the
    // object in that transaction.
    if (previousPath) await queueIfUnlinked(previousPath);

    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/edit`);

    return { success: true };
  } catch (error) {
    safeConsole.error("Error removing project waiver:", error);
    return { error: "An unexpected error occurred" };
  }
}
