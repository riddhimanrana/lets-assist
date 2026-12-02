import { partialScanErrors } from "@/lib/projects/paper-signup/scan-warnings";
import { extractImage, mapInOrder } from "./scan-extraction";
import {
  createPrintedRosterResolver,
  indexSessionSignups,
  printedEmailConflicts,
  newStagingState,
  stageExtractedPage,
  type ScanCandidate,
} from "./scan-staging";
import { revalidateScanAccess, ScanAccessError } from "./scan-access";
import { resolveAuthorizedAttendancePrintReferences } from "@/lib/attendance/print-manifest";
import { loadScanCandidatePages } from "./scan-candidates";
import { safeConsole } from "@/lib/safe-console";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  activeOrganizationRole,
  canManageProjectAccess,
} from "@/lib/projects/management-access";
import { consumeAiQuota } from "@/lib/ai/rate-limit";
import { getRequestIp } from "@/lib/ai/parse-project-rate-limit-config";
import { PAPER_SCAN_MAX_ROWS_PER_BATCH } from "@/lib/ai/paper-signup-schema";
import { buildPaperSignupExtractionPrompt } from "@/lib/ai/paper-signup-prompt";
import { getAttendanceScheduleWindow } from "@/lib/attendance/challenge";
import { getScheduleIdAliases } from "@/lib/projects/hours-publish-key";
import type { Project } from "@/types";

// Allow time for ten vision calls, read four at a time, and their fallbacks.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const SCAN_USER_LIMIT = 6;
const SCAN_IP_LIMIT = 20;
const SCAN_PROJECT_LIMIT = 10;
const SCAN_WINDOW_SECONDS = 3600;
const EXTRACTION_LEASE_MS = 10 * 60 * 1000;
const EXTRACTION_ROUTE_BUDGET_MS = 270 * 1000;
/** Pages read at once. Rows are still staged in page order. */
const EXTRACTION_CONCURRENCY = 4;

const scanRequestSchema = z
  .object({
    batchId: z.string().uuid(),
  })
  .strict();

export async function POST(req: NextRequest) {
  const admin = getAdminClient();
  let claimedBatch: { id: string; claimId: string } | null = null;

  try {
    const { user, error: authError } = await getAuthUser({ sensitive: true });
    if (authError || !user) {
      return Response.json(
        { error: "Authentication required" },
        { status: 401 },
      );
    }

    const parsedRequest = scanRequestSchema.safeParse(
      await req.json().catch(() => null),
    );
    if (!parsedRequest.success) {
      return Response.json({ error: "Invalid request" }, { status: 400 });
    }
    const { batchId } = parsedRequest.data;

    const { data: batch, error: batchError } = await admin
      .from("project_paper_scan_batches")
      .select(
        "id, project_id, schedule_id, status, updated_at, projects(id, creator_id, organization_id, can_be_managed_by_staff, event_type, schedule, project_timezone, title)",
      )
      .eq("id", batchId)
      .single();

    if (batchError || !batch || !batch.projects) {
      return Response.json({ error: "Batch not found" }, { status: 404 });
    }
    const project = batch.projects as unknown as Project & {
      organization_id: string | null;
      can_be_managed_by_staff: boolean | null;
    };

    let organizationRole: string | null = null;
    if (project.organization_id && project.creator_id !== user.id) {
      const { data: membership } = await admin
        .from("organization_members")
        .select("role, status")
        .eq("organization_id", project.organization_id)
        .eq("user_id", user.id)
        .maybeSingle();
      organizationRole = activeOrganizationRole(membership);
    }

    if (
      !canManageProjectAccess({
        creatorId: project.creator_id,
        userId: user.id,
        organizationRole,
        canBeManagedByStaff: project.can_be_managed_by_staff ?? false,
      })
    ) {
      return Response.json({ error: "Not authorized" }, { status: 403 });
    }

    if (!["draft", "failed", "extracting"].includes(batch.status)) {
      return Response.json(
        { error: "This batch has already been extracted." },
        { status: 409 },
      );
    }
    if (
      batch.status === "extracting" &&
      new Date(batch.updated_at).getTime() > Date.now() - EXTRACTION_LEASE_MS
    ) {
      return Response.json(
        { error: "This batch is already being scanned." },
        { status: 409 },
      );
    }

    const requestIp = getRequestIp(req.headers);
    const quota = await consumeAiQuota({
      feature: "paper-signup-scan",
      windowSeconds: SCAN_WINDOW_SECONDS,
      buckets: [
        { scope: "user", identifier: user.id, limit: SCAN_USER_LIMIT },
        ...(requestIp
          ? [
              {
                scope: "ip",
                identifier: requestIp,
                limit: SCAN_IP_LIMIT,
              },
            ]
          : []),
        {
          scope: "project",
          identifier: batch.project_id,
          limit: SCAN_PROJECT_LIMIT,
        },
      ],
    });
    if (!quota.allowed) {
      const retryAfterSeconds = Math.max(
        Math.ceil((new Date(quota.resetAt).getTime() - Date.now()) / 1_000),
        1,
      );
      return Response.json(
        { error: "Too many scans right now. Please try again shortly." },
        {
          status: 429,
          headers: { "Retry-After": retryAfterSeconds.toString() },
        },
      );
    }

    const window = getAttendanceScheduleWindow(project, batch.schedule_id);
    if (!window) {
      return Response.json(
        { error: "This slot's schedule could not be resolved." },
        { status: 422 },
      );
    }
    const timezone = project.project_timezone || "America/Los_Angeles";
    const extractionDeadlineMs = Date.now() + EXTRACTION_ROUTE_BUDGET_MS;

    const { data: images, error: imagesError } = await admin
      .from("project_paper_scan_images")
      .select("id, object_path, content_type, sequence")
      .eq("batch_id", batchId)
      .order("sequence");
    if (imagesError || !images || images.length === 0) {
      return Response.json(
        { error: "This batch has no photos to scan." },
        { status: 422 },
      );
    }

    const claimId = randomUUID();
    const { data: claimed, error: claimError } = await admin
      .from("project_paper_scan_batches")
      .update({
        status: "extracting",
        extraction_error: null,
        extraction_claim_id: claimId,
      })
      .eq("id", batchId)
      .eq("status", batch.status)
      .eq("updated_at", batch.updated_at)
      .select("id")
      .maybeSingle();
    if (claimError) {
      throw new Error(`Failed to claim scan batch: ${claimError.code}`);
    }
    if (!claimed) {
      return Response.json(
        { error: "This batch is already being scanned." },
        { status: 409 },
      );
    }
    claimedBatch = { id: batchId, claimId };
    // Idempotent restart after a crash: clear any partial staging rows.
    const { error: clearRowsError } = await admin
      .from("project_paper_scan_rows")
      .delete()
      .eq("batch_id", batchId);
    if (clearRowsError) {
      throw new Error(
        `Failed to clear prior scan rows: ${clearRowsError.code}`,
      );
    }

    const slotStart = new Date(window.startsAt);
    const prompt = buildPaperSignupExtractionPrompt({
      projectTitle: project.title,
      slotLabel: batch.schedule_id,
      slotDate: slotStart.toLocaleDateString("en-CA", { timeZone: timezone }),
      slotStart: slotStart.toLocaleTimeString("en-GB", {
        timeZone: timezone,
        hour: "2-digit",
        minute: "2-digit",
      }),
      slotEnd: new Date(window.endsAt).toLocaleTimeString("en-GB", {
        timeZone: timezone,
        hour: "2-digit",
        minute: "2-digit",
      }),
      timezone,
    });

    // Candidate identities for fuzzy matching: every signup on this project
    // (any slot — people sign the wrong sheet), plus anonymous identities.
    // Never a global name search; cross-tenant identity lookups are only by
    // exact email, inside the commit RPC.
    const [signupCandidates, anonCandidates] = await Promise.all([
      loadScanCandidatePages((start, end) =>
        admin
          .from("project_signups")
          .select(
            "id, user_id, anonymous_id, schedule_id, created_at, profiles(full_name, email, phone), anonymous_signups(name, email, phone_number)",
          )
          .eq("project_id", batch.project_id)
          .neq("status", "rejected")
          .order("created_at")
          .order("id")
          .range(start, end),
      ),
      loadScanCandidatePages((start, end) =>
        admin
          .from("anonymous_signups")
          .select("id, name, email, phone_number, created_at")
          .eq("project_id", batch.project_id)
          .order("created_at")
          .order("id")
          .range(start, end),
      ),
    ]);

    const sessionAliases = new Set(
      getScheduleIdAliases(project, batch.schedule_id),
    );
    const candidates: ScanCandidate[] = [];
    for (const signup of signupCandidates ?? []) {
      const profile = signup.profiles as unknown as {
        full_name: string | null;
        email: string | null;
        phone: string | null;
      } | null;
      const anon = signup.anonymous_signups as unknown as {
        name: string | null;
        email: string | null;
        phone_number: string | null;
      } | null;
      candidates.push({
        signupId: signup.id,
        userId: signup.user_id,
        anonymousId: signup.anonymous_id,
        scheduleId: signup.schedule_id,
        name: profile?.full_name ?? anon?.name ?? null,
        email: profile?.email ?? anon?.email ?? null,
        phone: profile?.phone ?? anon?.phone_number ?? null,
      });
    }
    // People sign the wrong sheet, so every signup stays a candidate, but a
    // tie between two same-named people goes to the one on this session.
    candidates.sort(
      (first, second) =>
        Number(sessionAliases.has(second.scheduleId ?? "")) -
        Number(sessionAliases.has(first.scheduleId ?? "")),
    );
    const linkedAnonIds = new Set(
      candidates.map((candidate) => candidate.anonymousId).filter(Boolean),
    );
    for (const anon of anonCandidates ?? []) {
      if (linkedAnonIds.has(anon.id)) continue;
      candidates.push({
        signupId: null,
        userId: null,
        anonymousId: anon.id,
        scheduleId: null,
        name: anon.name,
        email: anon.email,
        phone: anon.phone_number,
      });
    }

    const warnings: string[] = [];
    const modelsUsed = new Set<string>();
    const staging = newStagingState();
    const stagedRows = staging.rows;
    let imagesProcessed = 0;

    const attempts = await mapInOrder(
      images,
      EXTRACTION_CONCURRENCY,
      async (image) => {
        const { data: blob, error: downloadError } = await admin.storage
          .from("paper-signup-scans")
          .download(image.object_path);
        if (downloadError || !blob) return null;
        return extractImage({
          prompt,
          imageBytes: new Uint8Array(await blob.arrayBuffer()),
          mediaType: image.content_type,
          userId: user.id,
          organizationId: project.organization_id ?? undefined,
          deadlineMs: extractionDeadlineMs,
        });
      },
    );

    const sessionSignupsByName = indexSessionSignups(
      candidates,
      sessionAliases,
    );
    const resolvePrintedRoster = createPrintedRosterResolver(
      admin,
      project,
      batch.schedule_id,
    );
    for (const [index, image] of images.entries()) {
      const attempt = attempts[index];
      if (!attempt) {
        warnings.push(`image_${image.sequence}_unreadable`);
        continue;
      }
      attempt.modelsTried.forEach((model) => modelsUsed.add(model));
      if (!attempt.extraction) {
        warnings.push(`image_${image.sequence}_failed`);
        continue;
      }
      imagesProcessed += 1;
      if (!attempt.extraction.sheetLegible) {
        warnings.push(`image_${image.sequence}_illegible`);
      }
      if (attempt.extraction.rows.length === 0) {
        warnings.push(`image_${image.sequence}_no_rows`);
      }
      if (attempt.modelsTried.length > 1) {
        // The primary reader failed; the backup is less exact with times.
        warnings.push(`image_${image.sequence}_fallback`);
      }
      const printed = await resolvePrintedRoster(attempt.extraction.sheetCode);
      if (printed && !printed.inSession) {
        warnings.push(`image_${image.sequence}_other_session`);
      }
      stageExtractedPage({
        state: staging,
        batchId,
        projectId: batch.project_id,
        image,
        extraction: attempt.extraction,
        modelId: attempt.modelId,
        window,
        timezone,
        candidates,
        printed,
        sessionSignupsByName,
      });
    }

    if (imagesProcessed === 0 || stagedRows.length === 0) {
      await revalidateScanAccess(admin, batch.project_id, user.id);
      const { data: failedBatch, error: failError } = await admin
        .from("project_paper_scan_batches")
        .update({
          status: "failed",
          extraction_error:
            imagesProcessed === 0
              ? "no_images_extracted"
              : "no_readable_attendance_rows",
          models_used: [...modelsUsed],
          extraction_claim_id: null,
        })
        .eq("id", batchId)
        .eq("extraction_claim_id", claimId)
        .select("id")
        .maybeSingle();
      if (failError || !failedBatch) {
        throw new Error(
          `Failed to settle unreadable scan: ${failError?.code ?? "claim_lost"}`,
        );
      }
      claimedBatch = null;
      return Response.json(
        {
          error:
            "No readable attendance rows were found. Try clearer photos or add attendance manually.",
        },
        { status: 422 },
      );
    }

    if (stagedRows.length > 0) {
      if (stagedRows.length > PAPER_SCAN_MAX_ROWS_PER_BATCH) {
        await revalidateScanAccess(admin, batch.project_id, user.id);
        const { error } = await admin
          .from("project_paper_scan_batches")
          .update({
            status: "failed",
            extraction_error: "too_many_rows",
            extraction_claim_id: null,
          })
          .eq("id", batchId)
          .eq("extraction_claim_id", claimId);
        if (error)
          throw new Error(`Failed to settle oversized scan: ${error.code}`);
        claimedBatch = null;
        return Response.json(
          {
            error:
              "These photos contain more than 300 rows. Split them into smaller batches so every row can be reviewed.",
          },
          { status: 422 },
        );
      }
      const referenceRows = stagedRows.filter(
        (row) =>
          row.raw_extraction.sheetReference || row.raw_extraction.rowReference,
      );
      const printedMatches = await resolveAuthorizedAttendancePrintReferences(
        { admin, project, userId: user.id },
        {
          projectId: batch.project_id,
          scheduleId: batch.schedule_id,
          references: referenceRows.map((row) => ({
            sheetReference: row.raw_extraction.sheetReference ?? "",
            rowReference: row.raw_extraction.rowReference ?? "",
          })),
        },
      );
      referenceRows.forEach((row, index) => {
        const printed = printedMatches[index];
        if (!printed) row.outcome_detail = "printed_reference_needs_review";
        else if (printed.signupId) {
          if (row.match_reasons.includes("printed_contact_conflict")) return;
          if (printedEmailConflicts(printed, row.email, candidates)) {
            row.decision = "pending";
            row.match_reasons = ["exact_email", "printed_contact_conflict"];
            if (row.raw_extraction.reviewHints)
              row.raw_extraction.reviewHints.printedRoster = false;
            return;
          }
          Object.assign(row, {
            match_kind: "existing_signup",
            match_signup_id: printed.signupId,
            match_user_id: printed.userId,
            match_anonymous_id: printed.anonymousId,
            match_score: 1,
            match_reasons: [],
          });
        }
      });
      await revalidateScanAccess(admin, batch.project_id, user.id);
      const { error: insertError } = await admin
        .from("project_paper_scan_rows")
        .insert(stagedRows);
      if (insertError) {
        throw new Error(`Failed to stage rows: ${insertError.code}`);
      }
    }

    await revalidateScanAccess(admin, batch.project_id, user.id);
    const { data: reviewBatch, error: reviewError } = await admin
      .from("project_paper_scan_batches")
      .update({
        status: "review",
        extraction_error: partialScanErrors(warnings),
        extracted_row_count: stagedRows.length,
        models_used: [...modelsUsed],
        extracted_at: new Date().toISOString(),
        extraction_claim_id: null,
      })
      .eq("id", batchId)
      .eq("extraction_claim_id", claimId)
      .select("id")
      .maybeSingle();
    if (reviewError || !reviewBatch) {
      throw new Error(
        `Failed to settle extracted scan: ${reviewError?.code ?? "claim_lost"}`,
      );
    }
    claimedBatch = null;
    return Response.json({
      batchId,
      rowCount: stagedRows.length,
      imagesProcessed,
      modelsUsed: [...modelsUsed],
      warnings,
    });
  } catch (error) {
    safeConsole.error("Paper signup scan failed:", error);
    if (claimedBatch) {
      await admin
        .from("project_paper_scan_batches")
        .update({
          status: "failed",
          extraction_error: "extraction_crashed",
          extraction_claim_id: null,
        })
        .eq("id", claimedBatch.id)
        .eq("extraction_claim_id", claimedBatch.claimId);
    }
    if (error instanceof ScanAccessError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    return Response.json(
      { error: "Scanning failed. Please try again." },
      { status: 500 },
    );
  }
}
