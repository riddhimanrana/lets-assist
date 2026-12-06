import {
  isOrganizationEnrollmentPaused,
  ENROLLMENT_PAUSED_MESSAGE,
} from "@/lib/organization/enrollment-admission";
import "server-only";
import { observeWorkerRun } from "@/lib/cron/worker-observation";
import { safeConsole } from "@/lib/safe-console";
import { runNextCsfSheetSync } from "@/lib/plugins/private/plugins/dvhs-csf/services/sheet-sync-engine";
import { isCsfWorkerEnabled } from "@/lib/cron/csf-worker-controls";

import { cronAuthShapeProbe } from "@/lib/cron/auth-shape-probe";
import { cronTokens, isCronBearerAuthorized } from "@/lib/cron/cron-auth";
import { createPluginAdminClient } from "@/lib/plugins/supabase";
import { linkCsfClassSheetAction } from "@/lib/plugins/private/plugins/dvhs-csf/server/actions/class-sheet-sync";
import { type CsfClassWorkbookWorkerContext } from "@/lib/plugins/private/plugins/dvhs-csf/services/class-workbook-worker-context";
import { prepareNextCsfAutomaticApplicationSheet } from "@/lib/plugins/private/plugins/dvhs-csf/services/automatic-application-sheet-refresh";
import { checkNextCsfAutomaticClassWorkbook } from "@/lib/plugins/private/plugins/dvhs-csf/services/automatic-class-workbook-check";
import { dispatchCsfAutomaticClassPreviews } from "@/lib/plugins/private/plugins/dvhs-csf/services/automatic-class-preview-dispatch";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 800;

const claimSchema = z.discriminatedUnion("claimed", [
  z.object({ claimed: z.literal(false) }),
  z.object({
    claimed: z.literal(true),
    jobId: z.string().uuid(),
    leaseToken: z.string().uuid(),
    organizationId: z.string().uuid(),
    cohortId: z.string().uuid(),
    workbookId: z.string().uuid(),
    driveFileId: z.string().min(1),
    ownerUserId: z.string().uuid(),
    providerVersion: z.string().regex(/^[1-9][0-9]{0,18}$/u),
  }),
]);
const finishSchema = z.object({
  finished: z.literal(true),
  status: z.enum(["completed", "needs_reconnect", "blocked", "failed"]),
});
const applicationResultSchema = z.object({
  status: z.enum([
    "idle",
    "unchanged",
    "prepared",
    "needs_reconnect",
    "blocked",
    "retryable",
    "unknown",
  ]),
  claimed: z.number().int().min(0).max(1),
  prepared: z.number().int().min(0).max(1),
});

const metadataResultSchema = z.object({
  status: z.enum([
    "idle",
    "queued",
    "unchanged",
    "needs_reconnect",
    "blocked",
    "retryable",
    "unknown",
  ]),
  claimed: z.number().int().min(0).max(1),
  queued: z.number().int().min(0).max(1),
});

const dispatchResultSchema = z.object({
  checked: z.number().int().min(0).max(8),
  queued: z.number().int().min(0).max(8),
  needsAttention: z.number().int().min(0).max(8),
  blocked: z.number().int().min(0).max(8),
  unknown: z.number().int().min(0).max(1),
});

function isAuthorized(request: NextRequest): boolean {
  return isCronBearerAuthorized(
    request.headers.get("authorization"),
    cronTokens(process.env.CSF_WORKBOOK_WORKER_SECRET_TOKEN),
  );
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control":
        "private, no-cache, no-store, max-age=0, must-revalidate",
    },
  });
}

type WorkbookFailureCode =
  | "worker_context_unavailable"
  | "workbook_metadata_unavailable"
  | "semester_tabs_unavailable"
  | "prepublication_failure"
  | "publication_outcome_unknown"
  | "unclassified_failure"
  | "workbook_exception";

const workbookFailureCodes: ReadonlyMap<string, WorkbookFailureCode> = new Map([
  ["Unauthorized.", "worker_context_unavailable"],
  [
    "The class workbook could not be checked right now.",
    "workbook_metadata_unavailable",
  ],
  [
    "The semester tabs could not be read right now.",
    "semester_tabs_unavailable",
  ],
  [
    "The workbook refresh could not be completed right now.",
    "prepublication_failure",
  ],
  [
    "The workbook refresh outcome could not be confirmed.",
    "publication_outcome_unknown",
  ],
]);

function logWorkbookFailure(
  failureCode: WorkbookFailureCode,
  disposition: "retryable" | "unknown",
  startedAt: number,
) {
  safeConsole.warn("CSF workbook refresh unsettled", {
    failureCode,
    disposition,
    elapsedMs: Math.max(0, Date.now() - startedAt),
  });
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) return json({ error: "Unauthorized" }, 401);
  const probe = cronAuthShapeProbe("csf-class-workbook-refresh", request);
  if (probe) return probe;
  if (!(await isCsfWorkerEnabled("workbook_refresh"))) {
    return json({ enabled: false, claimed: 0, prepared: 0, blocked: 0 });
  }
  return observeWorkerRun("csf-class-workbook-refresh", async () => {
    const workerSecret = process.env.CSF_WORKBOOK_WORKER_SECRET_TOKEN;
    if (!workerSecret) {
      return json({ error: "Workbook worker secret unavailable" }, 503);
    }

    if (isOrganizationEnrollmentPaused()) {
      // Import preparation and automatic commits can enroll members. The
      // independent Sheets exporter can still service its opted-in destinations.
      const sheetSync = await runNextCsfSheetSync().catch(() => ({
        status: "blocked",
        exported: 0,
        changes: 0,
      }));
      return json(
        {
          enabled: true,
          claimed: 0,
          prepared: 0,
          blocked: 0,
          enrollmentDeferred: true,
          sheetSync,
          message: ENROLLMENT_PAUSED_MESSAGE,
        },
        sheetSync.status === "blocked" ? 503 : 200,
      );
    }
    const workbookStartedAt = Date.now();
    const [workbook, application, metadata, dispatch, sheetSync] =
      await Promise.allSettled([
        refreshClassWorkbook(workerSecret, workbookStartedAt).catch((error) => {
          logWorkbookFailure(
            "workbook_exception",
            "unknown",
            workbookStartedAt,
          );
          throw error;
        }),
        prepareNextCsfAutomaticApplicationSheet(),
        checkNextCsfAutomaticClassWorkbook(),
        dispatchCsfAutomaticClassPreviews(),
        runNextCsfSheetSync(),
      ]);
    const syncSummary =
      sheetSync.status === "fulfilled"
        ? sheetSync.value
        : { status: "blocked", exported: 0, changes: 0 };
    const workbookResponse =
      workbook.status === "fulfilled"
        ? workbook.value
        : json({ error: "Workbook preparation did not settle" }, 503);
    const applications =
      application.status === "fulfilled"
        ? applicationResultSchema.safeParse(application.value)
        : null;
    const checks =
      metadata.status === "fulfilled"
        ? metadataResultSchema.safeParse(metadata.value)
        : null;
    const dispatched =
      dispatch.status === "fulfilled"
        ? dispatchResultSchema.safeParse(dispatch.value)
        : null;
    const dispatchSummary = dispatched?.success
      ? dispatched.data
      : { checked: 0, queued: 0, needsAttention: 0, blocked: 0, unknown: 1 };
    const dispatchIdle = Object.values(dispatchSummary).every(
      (count) => count === 0,
    );
    if (
      applications?.success &&
      applications.data.status === "idle" &&
      checks?.success &&
      checks.data.status === "idle" &&
      dispatchIdle &&
      syncSummary.status === "idle"
    )
      return workbookResponse;
    const applicationSummary = applications?.success
      ? applications.data
      : { status: "unknown", claimed: 0, prepared: 0 };
    const metadataSummary = checks?.success
      ? checks.data
      : { status: "unknown", claimed: 0, queued: 0 };
    const unsettled =
      applicationSummary.status === "unknown" ||
      applicationSummary.status === "retryable" ||
      metadataSummary.status === "unknown" ||
      metadataSummary.status === "retryable" ||
      dispatchSummary.unknown > 0 ||
      syncSummary.status === "blocked";
    return json(
      {
        ...(await workbookResponse.json()),
        ...(syncSummary.status === "idle" ? {} : { sheetSync: syncSummary }),
        ...(applicationSummary.status === "idle"
          ? {}
          : { applications: applicationSummary }),
        ...(metadataSummary.status === "idle"
          ? {}
          : { workbookChecks: metadataSummary }),
        ...(dispatchIdle ? {} : { automaticClassImports: dispatchSummary }),
      },
      unsettled ? 503 : workbookResponse.status,
    );
  });
}

async function refreshClassWorkbook(workerSecret: string, startedAt: number) {
  const plugin = createPluginAdminClient();
  const { data, error } = await plugin.rpc(
    "csf_claim_class_workbook_refresh_job",
    { p_lease_seconds: 300 },
  );
  if (error) return json({ error: "Workbook queue unavailable" }, 503);
  const claim = claimSchema.safeParse(data);
  if (!claim.success) {
    return json({ error: "Workbook queue returned invalid data" }, 503);
  }
  if (!claim.data.claimed) {
    return json({ enabled: true, claimed: 0, prepared: 0, blocked: 0 });
  }

  const workerContext: CsfClassWorkbookWorkerContext = {
    jobId: claim.data.jobId,
    leaseToken: claim.data.leaseToken,
    actorUserId: claim.data.ownerUserId,
    secret: workerSecret,
  };
  const formData = new FormData();
  formData.set("cohortId", claim.data.cohortId);
  formData.set("spreadsheet", claim.data.driveFileId);
  formData.set("expectedProviderVersion", claim.data.providerVersion);
  const result = await linkCsfClassSheetAction(
    claim.data.organizationId,
    formData,
    workerContext,
  );
  if (
    result.workerDisposition === "retryable" ||
    result.workerDisposition === "unknown"
  ) {
    const failureCode =
      typeof result.error === "string"
        ? (workbookFailureCodes.get(result.error) ?? "unclassified_failure")
        : "unclassified_failure";
    logWorkbookFailure(failureCode, result.workerDisposition, startedAt);
    return json({ error: "Workbook preparation did not settle" }, 503);
  }
  if (
    result.workerDisposition !== "completed" &&
    result.workerDisposition !== "needs_reconnect" &&
    result.workerDisposition !== "blocked"
  ) {
    return json({ error: "Workbook preparation returned invalid data" }, 503);
  }
  const status = result.workerDisposition;
  const preparedCount = result.preparedTermCodes?.length ?? 0;
  const templateCount = result.templateTermCodes?.length ?? 0;
  const blockedCount = result.success
    ? (result.missingTabTermCodes?.length ?? 0) +
      (result.blockedTermCodes?.length ?? 0)
    : 1;
  const { data: finishData, error: finishError } = await plugin.rpc(
    "csf_finish_class_workbook_refresh_job",
    {
      p_job_id: claim.data.jobId,
      p_lease_token: claim.data.leaseToken,
      p_status: status,
      p_discovered_tabs: result.discoveredTabs ?? [],
      p_prepared_count: preparedCount,
      p_template_count: templateCount,
      p_blocked_count: blockedCount,
      p_error_code:
        status === "completed"
          ? null
          : status === "needs_reconnect"
            ? "google_access_missing"
            : "workbook_preparation_blocked",
    },
  );
  if (finishError) {
    return json({ error: "Workbook result could not be settled" }, 503);
  }
  const finish = finishSchema.safeParse(finishData);
  if (!finish.success) {
    return json({ error: "Workbook result could not be settled" }, 503);
  }

  const settledStatus = finish.data.status;
  const settledBlockedCount =
    settledStatus === "completed" ? blockedCount : Math.max(blockedCount, 1);

  return json({
    enabled: true,
    claimed: 1,
    prepared: settledStatus === "completed" ? preparedCount : 0,
    templates: settledStatus === "completed" ? templateCount : 0,
    blocked: settledBlockedCount,
    status: settledStatus,
  });
}

export async function GET(request: NextRequest) {
  return POST(request);
}
