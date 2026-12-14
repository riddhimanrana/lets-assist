import { cronAuthShapeProbe } from "@/lib/cron/auth-shape-probe";
import { observeWorkerRun } from "@/lib/cron/worker-observation";
import { safeConsole } from "@/lib/safe-console";
import { NextRequest, NextResponse } from "next/server";
import { cronTokens, isCronBearerAuthorized } from "@/lib/cron/cron-auth";

import { getAdminClient } from "@/lib/supabase/admin";
import { drainPaperScanStorageDeletionQueue } from "@/lib/projects/paper-signup/cleanup-storage";

/**
 * Paper-scan retention: purge_expired_paper_scan_batches enqueues each
 * photo into the transactional outbox and deletes the staging rows in one
 * transaction; this worker drains the outbox afterwards. Committed batches
 * purge 7 days after commit (the photos are raw PII with no further use
 * once the signups exist); drafts and failures at 30 days.
 */

function authorizeCronRequest(request: NextRequest) {
  const tokens = cronTokens();

  if (tokens.length === 0) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Cron secret not configured" },
        { status: 500 },
      ),
    };
  }

  if (!isCronBearerAuthorized(request.headers.get("authorization"), tokens)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  return { ok: true } as const;
}

export async function GET(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.ok) return auth.response;
  const probe = cronAuthShapeProbe("paper-scan-cleanup", request);
  if (probe) return probe;

  return observeWorkerRun("paper-scan-cleanup", async () => {
    try {
      const supabase = getAdminClient();

      // Always retry previously committed outbox work first, even when this
      // run purges nothing new.
      const initialDrain = await drainPaperScanStorageDeletionQueue(supabase);
      if (initialDrain.error) {
        safeConsole.error(
          "Error draining paper-scan deletion queue:",
          initialDrain.error,
        );
      }

      const { data: purgedCount, error: purgeError } = await supabase.rpc(
        "purge_expired_paper_scan_batches",
        { p_limit: 50 },
      );
      if (purgeError) {
        safeConsole.error("Error purging expired scan batches:", purgeError);
        return NextResponse.json(
          { error: "Failed to purge expired scan batches" },
          { status: 500 },
        );
      }

      const finalDrain = await drainPaperScanStorageDeletionQueue(supabase);
      if (finalDrain.error) {
        safeConsole.error(
          "Error deleting purged scan photos:",
          finalDrain.error,
        );
      }

      const drainError = initialDrain.error ?? finalDrain.error;
      if (drainError) {
        return NextResponse.json(
          {
            error: drainError,
            purgedBatches: Number(purgedCount ?? 0),
            storageDeleted: initialDrain.deleted + finalDrain.deleted,
          },
          { status: 500 },
        );
      }

      return NextResponse.json({
        purgedBatches: Number(purgedCount ?? 0),
        storageDeleted: initialDrain.deleted + finalDrain.deleted,
      });
    } catch (error) {
      safeConsole.error("Paper-scan cleanup cron failed:", error);
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 },
      );
    }
  });
}
