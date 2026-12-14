import { cronAuthShapeProbe } from "@/lib/cron/auth-shape-probe";
import { workerResponseSummary } from "@/lib/cron/worker-response-summary";
import { observeWorkerRun } from "@/lib/cron/worker-observation";
import { safeConsole } from "@/lib/safe-console";
import { NextRequest, NextResponse } from "next/server";
import { cronTokens, isCronBearerAuthorized } from "@/lib/cron/cron-auth";
import { performAiModerationScan } from "@/app/admin/moderation/ai-scan-logic";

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
  const probe = cronAuthShapeProbe("ai-moderation", request);
  if (probe) return probe;

  // Vercel Cron calls this route daily. The scan writes content flags and
  // report triage, so it does nothing until Production opts in.
  if (process.env.AI_MODERATION_WORKER_ENABLED !== "true") {
    return NextResponse.json({ enabled: false });
  }

  const summary = workerResponseSummary("ai-moderation");
  return observeWorkerRun(
    "ai-moderation",
    async () => {
      try {
        const result = await performAiModerationScan();
        summary.capture(result);
        return NextResponse.json({ enabled: true, ...result });
      } catch (error) {
        safeConsole.error("Cron job failed:", error);
        return NextResponse.json(
          {
            error:
              error instanceof Error ? error.message : "Internal server error",
          },
          { status: 500 },
        );
      }
    },
    summary,
  );
}
