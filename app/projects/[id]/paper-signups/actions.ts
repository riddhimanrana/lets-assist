"use server";
import { safeConsole } from "@/lib/safe-console";

import { z } from "zod";

import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { getAdminClient } from "@/lib/supabase/admin";
import { getAttendanceScheduleWindow } from "@/lib/attendance/challenge";
import { resolveScheduleId } from "@/utils/project";
import {
  drainPublicationEmails,
  loadDurablePublicationForRetry,
} from "@/lib/projects/hours-publication-email-service";
import {
  getPublishStateKey,
  issueCertificatesForSignups,
} from "../hours/certificate-issuance";
import {
  PAPER_SCAN_MAX_IMAGES,
  PAPER_SCAN_MAX_IMAGE_BYTES,
  PAPER_SCAN_MAX_ROWS_PER_BATCH,
} from "@/lib/ai/paper-signup-schema";
import { requirePaperScanAccess } from "./access";

const OBJECT_PATH_SEGMENT = "[0-9a-fA-F-]{36}";

const createBatchSchema = z
  .object({
    projectId: z.string().uuid(),
    scheduleId: z.string().trim().min(1).max(200),
    images: z
      .array(
        z
          .object({
            objectPath: z.string().min(1).max(500),
            sequence: z
              .number()
              .int()
              .min(0)
              .max(PAPER_SCAN_MAX_IMAGES - 1),
            byteSize: z.number().int().min(1).max(PAPER_SCAN_MAX_IMAGE_BYTES),
            contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
          })
          .strict(),
      )
      .min(1)
      .max(PAPER_SCAN_MAX_IMAGES),
  })
  .strict();

export async function createPaperScanBatch(input: {
  projectId: string;
  scheduleId: string;
  images: Array<{
    objectPath: string;
    sequence: number;
    byteSize: number;
    contentType: string;
  }>;
}): Promise<{ batchId: string } | { error: string }> {
  const parsed = createBatchSchema.safeParse(input);
  if (!parsed.success) {
    return { error: "Invalid scan batch request." };
  }
  const { projectId, images } = parsed.data;

  const access = await requirePaperScanAccess(projectId);
  if (!access.ok) return { error: access.error };
  const { admin, project, userId } = access;

  // The path prefix binds each object to this project; without this check a
  // caller could register another project's photos into their own batch.
  const pathPattern = new RegExp(
    `^paper_signups/${projectId}/${OBJECT_PATH_SEGMENT}/[0-9]+_[A-Za-z0-9_-]+\\.(jpg|jpeg|png|webp)$`,
  );
  if (!images.every((image) => pathPattern.test(image.objectPath))) {
    return {
      error: "One or more uploaded photos are not valid for this project.",
    };
  }

  const scheduleId = resolveScheduleId(project, parsed.data.scheduleId);
  if (!getAttendanceScheduleWindow(project, scheduleId)) {
    return { error: "That schedule slot could not be resolved." };
  }

  const { data: batch, error: batchError } = await admin
    .from("project_paper_scan_batches")
    .insert({
      project_id: projectId,
      schedule_id: scheduleId,
      created_by: userId,
      status: "draft",
      image_count: images.length,
    })
    .select("id")
    .single();
  if (batchError || !batch) {
    return { error: "Could not create the scan batch." };
  }

  const { error: imagesError } = await admin
    .from("project_paper_scan_images")
    .insert(
      images.map((image) => ({
        batch_id: batch.id,
        project_id: projectId,
        object_path: image.objectPath,
        sequence: image.sequence,
        byte_size: image.byteSize,
        content_type: image.contentType,
      })),
    );
  if (imagesError) {
    await admin.from("project_paper_scan_batches").delete().eq("id", batch.id);
    return { error: "Could not register the uploaded photos." };
  }

  return { batchId: batch.id };
}

const orphanCleanupSchema = z
  .object({
    projectId: z.string().uuid(),
    cleanupToken: z.string().uuid(),
    objectPaths: z
      .array(z.string().min(1).max(500))
      .min(1)
      .max(PAPER_SCAN_MAX_IMAGES),
  })
  .strict();

/**
 * Record uploads that succeeded before a batch could be created. The browser
 * may still delete them immediately, but the service-only outbox is the durable
 * recovery path when that best-effort removal or its response is lost.
 */
export async function queueOrphanedPaperScanUploads(input: {
  projectId: string;
  cleanupToken: string;
  objectPaths: string[];
}): Promise<{ success: true } | { registered: true } | { error: string }> {
  const parsed = orphanCleanupSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid scan cleanup request." };

  const { user, error: authError } = await getAuthUser();
  if (authError || !user) return { error: "Authentication required." };
  const admin = getAdminClient();

  const pathPattern = new RegExp(
    `^paper_signups/${parsed.data.projectId}/${OBJECT_PATH_SEGMENT}/[0-9]+_[A-Za-z0-9_-]+\\.(jpg|jpeg|png|webp)$`,
  );
  if (!parsed.data.objectPaths.every((path) => pathPattern.test(path))) {
    return { error: "Invalid scan cleanup path." };
  }

  // Cleanup authority is intentionally narrower than project-management
  // authority. A manager can lose project access after their browser uploads
  // bytes but before batch registration. The unguessable token stored on each
  // uploaded object proves this browser created the orphan without restoring
  // any access to the project or its existing scan evidence.
  const objectChecks = await Promise.all(
    parsed.data.objectPaths.map((objectPath) =>
      admin.storage.from("paper-signup-scans").info(objectPath),
    ),
  );
  if (
    objectChecks.some(
      ({ data, error }) =>
        error || data?.metadata?.cleanupToken !== parsed.data.cleanupToken,
    )
  ) {
    return { error: "Could not verify the uploaded photos for cleanup." };
  }

  const { data: queueResult, error } = await admin.rpc(
    "queue_orphaned_paper_scan_uploads",
    { p_object_paths: parsed.data.objectPaths },
  );
  if (error) {
    return { error: "Could not verify the scan registration state." };
  }
  if (
    queueResult &&
    typeof queueResult === "object" &&
    !Array.isArray(queueResult) &&
    queueResult.registered === true
  ) {
    return { registered: true };
  }
  return { success: true };
}

const updateRowSchema = z
  .object({
    projectId: z.string().uuid(),
    batchId: z.string().uuid(),
    rowId: z.string().uuid(),
    patch: z
      .object({
        name: z.string().trim().max(200).nullable().optional(),
        email: z.string().trim().max(320).nullable().optional(),
        phone: z.string().trim().max(40).nullable().optional(),
        checkInTime: z
          .string()
          .datetime({ offset: true })
          .nullable()
          .optional(),
        checkOutTime: z
          .string()
          .datetime({ offset: true })
          .nullable()
          .optional(),
        signaturePresent: z.boolean().optional(),
        decision: z.enum(["pending", "include", "exclude"]).optional(),
        matchSignupId: z.string().uuid().nullable().optional(),
        attendanceIntervals: z
          .array(
            z
              .object({
                checkIn: z.string().datetime({ offset: true }).nullable(),
                checkOut: z.string().datetime({ offset: true }).nullable(),
              })
              .strict(),
          )
          .max(20)
          .optional(),
        reviewAcknowledged: z.boolean().optional(),
        identityConfirmed: z.boolean().optional(),
        timeExceptionReason: z.string().trim().max(1000).nullable().optional(),
        expectedRevision: z.number().int().nonnegative().optional(),
      })
      .strict(),
  })
  .strict();

export async function updatePaperScanRow(input: {
  projectId: string;
  batchId: string;
  rowId: string;
  patch: {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    checkInTime?: string | null;
    checkOutTime?: string | null;
    signaturePresent?: boolean;
    decision?: "pending" | "include" | "exclude";
    matchSignupId?: string | null;
    attendanceIntervals?: Array<{
      checkIn: string | null;
      checkOut: string | null;
    }>;
    reviewAcknowledged?: boolean;
    identityConfirmed?: boolean;
    timeExceptionReason?: string | null;
    expectedRevision?: number;
  };
}): Promise<{ success: true } | { error: string }> {
  const parsed = updateRowSchema.safeParse(input);
  if (!parsed.success) {
    return { error: "Invalid row update." };
  }
  const { projectId, batchId, rowId, patch } = parsed.data;

  const access = await requirePaperScanAccess(projectId);
  if (!access.ok) return { error: access.error };
  const { admin, userId } = access;

  const email =
    patch.email === undefined
      ? undefined
      : patch.email === null || patch.email.length === 0
        ? null
        : patch.email.toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "That email address doesn't look valid." };
  }

  // raw_extraction is never touched: the AI's output stays immutable
  // evidence, separate from the reviewer's working copy. The RPC locks the
  // parent batch in the same order as commit/discard and rechecks review state
  // before applying this patch.
  const rpcPatch = {
    ...patch,
    ...(email !== undefined ? { email } : {}),
  };
  const { data: outcome, error: updateError } = await admin.rpc(
    "update_paper_scan_review_row",
    {
      p_batch_id: batchId,
      p_project_id: projectId,
      p_row_id: rowId,
      p_actor_id: userId,
      p_patch: rpcPatch,
    },
  );
  if (updateError) {
    if (
      updateError.code === "22023" &&
      updateError.message === "attendance row already combined"
    )
      return {
        error: "This row was combined into another row. Edit the combined row.",
      };
    if (
      updateError.code === "22023" &&
      updateError.message === "saved attendance must remain included"
    )
      return {
        error:
          "This row already has saved attendance. Review it to make changes.",
      };
    return {
      error:
        updateError.code === "PT409"
          ? "This row changed in another window. Reload before editing."
          : updateError.code === "23514"
            ? "Check-out must be after check-in."
            : "Could not save the row.",
    };
  }
  if (outcome === "not_review") {
    return { error: "This batch is no longer in review." };
  }
  if (outcome !== "updated") return { error: "Batch or row not found." };

  return { success: true };
}

export async function getPaperScanImageUrls(input: {
  projectId: string;
  batchId: string;
}): Promise<
  | { urls: Array<{ imageId: string; sequence: number; url: string }> }
  | { error: string }
> {
  const access = await requirePaperScanAccess(input.projectId);
  if (!access.ok) return { error: access.error };
  const { admin } = access;

  const { data: images } = await admin
    .from("project_paper_scan_images")
    .select("id, object_path, sequence")
    .eq("batch_id", input.batchId)
    .eq("project_id", input.projectId)
    .is("purged_at", null)
    .order("sequence");
  if (!images || images.length === 0) return { urls: [] };

  const { data: signed, error: signError } = await admin.storage
    .from("paper-signup-scans")
    .createSignedUrls(
      images.map((image) => image.object_path),
      900,
    );
  if (signError || !signed) {
    return { error: "Could not load the scan photos." };
  }

  return {
    urls: images.flatMap((image, index) => {
      const url = signed[index]?.signedUrl;
      return url ? [{ imageId: image.id, sequence: image.sequence, url }] : [];
    }),
  };
}

const commitSchema = z
  .object({
    projectId: z.string().uuid(),
    batchId: z.string().uuid(),
    rowIds: z
      .array(z.string().uuid())
      .min(1)
      .max(PAPER_SCAN_MAX_ROWS_PER_BATCH),
    allowOverCapacity: z.boolean(),
    idempotencyKey: z.string().uuid(),
  })
  .strict();

type CommitRpcRow = {
  row_id: string;
  outcome: string;
  signup_id: string | null;
  anonymous_id: string | null;
  user_id: string | null;
  over_capacity: boolean;
  detail: string | null;
};

export async function commitPaperScanBatch(input: {
  projectId: string;
  batchId: string;
  rowIds: string[];
  allowOverCapacity: boolean;
  idempotencyKey: string;
}): Promise<
  | {
      success: true;
      created: number;
      updated: number;
      rosterOnly: number;
      reconciled: number;
      overCapacity: number;
      failed: Array<{ rowId: string; detail: string }>;
      certificatesIssued: number;
      certificateErrors: string[];
      notificationsQueued: number;
    }
  | { error: string; uncertain?: true }
> {
  const parsed = commitSchema.safeParse(input);
  if (!parsed.success) {
    return { error: "Invalid commit request." };
  }
  const { projectId, batchId, rowIds, allowOverCapacity, idempotencyKey } =
    parsed.data;

  const access = await requirePaperScanAccess(projectId);
  if (!access.ok) return { error: access.error };
  const { admin, project, userId } = access;

  const { data: batch } = await admin
    .from("project_paper_scan_batches")
    .select("id, schedule_id, project_id")
    .eq("id", batchId)
    .eq("project_id", projectId)
    .single();
  if (!batch) return { error: "Batch not found." };

  const { data: rpcRows, error: rpcError } = await admin.rpc(
    "commit_paper_signup_batch",
    {
      p_batch_id: batchId,
      p_actor_id: userId,
      p_row_ids: rowIds,
      p_allow_over_capacity: allowOverCapacity,
      p_idempotency_key: idempotencyKey,
    },
  );
  if (rpcError) {
    safeConsole.error("Paper commit RPC failed:", rpcError.message);
    const unknown =
      !rpcError.code ||
      !/^[A-Z0-9]{5}$/.test(rpcError.code) ||
      rpcError.code.startsWith("08") ||
      rpcError.code === "40003";
    if (unknown)
      return {
        error: "The save result is unknown. Check your last save.",
        uncertain: true,
      };
    return {
      error:
        "Attendance could not be saved. Check the updated review and try again.",
    };
  }

  const results = (rpcRows ?? []) as CommitRpcRow[];
  const created = results.filter((row) => row.outcome === "signup_created");
  const updated = results.filter((row) => row.outcome === "signup_updated");
  const rosterOnly = results.filter((row) => row.outcome === "roster_only");
  const failed = results
    .filter((row) => row.outcome === "failed")
    .map((row) => ({ rowId: row.row_id, detail: row.detail ?? "failed" }));

  // The commit trigger creates one immutable notification outbox item for
  // every new anonymous identity in the same transaction. Delivery is handled
  // by a separately enabled worker; this action never sends inline.
  const newAnonymousIds = [
    ...new Set(
      created
        .map((row) => row.anonymous_id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  // The database attendance trigger atomically creates certificates for an
  // already-published session. This read reports that committed result; it
  // never performs a second, crash-prone issuance transaction.
  let certificatesIssued = 0;
  let certificateErrors: string[] = [];
  const committedSignupIds = [...created, ...updated]
    .map((row) => row.signup_id)
    .filter((id): id is string => Boolean(id));
  if (committedSignupIds.length > 0) {
    const { count, error: certificateStatusError } = await admin
      .from("certificates")
      .select("id", { count: "exact", head: true })
      .in("signup_id", committedSignupIds)
      .or("type.eq.verified,type.is.null");
    if (certificateStatusError) {
      certificateErrors = [
        "Attendance was saved, but certificate status could not be confirmed. Retry certificate issuance.",
      ];
    } else {
      certificatesIssued = count ?? 0;
      if (certificatesIssued > 0) {
        try {
          const durablePublication = await loadDurablePublicationForRetry(
            admin,
            {
              projectId,
              publishKey: getPublishStateKey(project, batch.schedule_id),
              projectTitle: project.title,
              projectTimezone: project.project_timezone ?? null,
            },
          );
          if (durablePublication) {
            const delivery = await drainPublicationEmails(durablePublication);
            certificateErrors.push(...delivery.errors);
          }
        } catch {
          certificateErrors.push(
            "Certificate email remains queued for retry from the Hours page.",
          );
        }
      }
    }
  }

  return {
    success: true,
    created: created.length,
    updated: updated.length,
    rosterOnly: rosterOnly.length,
    reconciled: results.filter(
      (row) =>
        row.outcome === "skipped" &&
        row.detail === "reconciled_existing_attendance",
    ).length,
    overCapacity: results.filter((row) => row.over_capacity).length,
    failed,
    certificatesIssued,
    certificateErrors,
    notificationsQueued: newAnonymousIds.length,
  };
}

export async function retryPaperScanCertificates(input: {
  projectId: string;
  batchId: string;
}): Promise<
  | { success: true; certificatesIssued: number; certificateErrors: string[] }
  | { error: string }
> {
  const parsed = z
    .object({ projectId: z.string().uuid(), batchId: z.string().uuid() })
    .strict()
    .safeParse(input);
  if (!parsed.success) return { error: "Invalid retry request." };

  const access = await requirePaperScanAccess(parsed.data.projectId);
  if (!access.ok) return { error: access.error };
  const { admin, project, userId } = access;

  const { data: batch, error: batchError } = await admin
    .from("project_paper_scan_batches")
    .select("id, schedule_id, status")
    .eq("id", parsed.data.batchId)
    .eq("project_id", parsed.data.projectId)
    .single();
  if (batchError || !batch) return { error: "Batch not found." };
  if (batch.status !== "committed") {
    return { error: "Attendance must be committed before retrying." };
  }
  const publishKey = getPublishStateKey(project, batch.schedule_id);
  if (project.published?.[publishKey] !== true) {
    return { error: "This session's hours are not published." };
  }

  const { data: rows, error: rowsError } = await admin
    .from("project_paper_scan_rows")
    .select("committed_signup_id")
    .eq("batch_id", batch.id)
    .in("outcome", ["signup_created", "signup_updated"])
    .not("committed_signup_id", "is", null);
  if (rowsError || !rows) return { error: "Could not load committed rows." };

  const signupIds = rows.flatMap((row) =>
    row.committed_signup_id ? [row.committed_signup_id] : [],
  );
  if (signupIds.length === 0)
    return { success: true, certificatesIssued: 0, certificateErrors: [] };
  const issuance = await issueCertificatesForSignups({
    projectId: parsed.data.projectId,
    scheduleId: batch.schedule_id,
    signupIds,
    actorId: userId,
  });
  const certificateErrors = [...issuance.errors];
  // A zero-row replay whose awards all have ledger-tracked delivery is a
  // completed retry: the ledger, not this action, records each outcome.
  // Without that ledger a zero-row replay cannot prove an earlier email
  // attempt reached its recipient; keep the operator on the explicit Hours
  // resend path instead of silently declaring delivery repaired.
  if (
    signupIds.length > 0 &&
    issuance.issued === 0 &&
    certificateErrors.length === 0 &&
    !issuance.deliveryDurable
  ) {
    certificateErrors.push("certificate_delivery_retry_required");
  }
  return {
    success: true,
    certificatesIssued: issuance.issued,
    certificateErrors,
  };
}

export async function discardPaperScanBatch(input: {
  projectId: string;
  batchId: string;
}): Promise<{ success: true } | { error: string }> {
  const access = await requirePaperScanAccess(input.projectId);
  if (!access.ok) return { error: access.error };
  const { admin, userId } = access;

  // The batch transition, image purge markers, and durable Storage outbox
  // rows are one database transaction. The RPC locks the same batch row as
  // commit_paper_signup_batch, so commit and discard cannot both win.
  const { data: outcome, error } = await admin.rpc("discard_paper_scan_batch", {
    p_batch_id: input.batchId,
    p_project_id: input.projectId,
    p_actor_id: userId,
  });
  if (error) {
    safeConsole.error("Paper discard RPC failed:", error.message);
    return { error: "Could not discard the batch." };
  }
  if (outcome === "not_found") return { error: "Batch not found." };
  if (outcome === "committed") {
    return { error: "A committed batch cannot be discarded." };
  }
  if (outcome !== "discarded") return { error: "Could not discard the batch." };

  return { success: true };
}
