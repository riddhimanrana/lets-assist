import { cronAuthShapeProbe } from "@/lib/cron/auth-shape-probe";
import { workerHeartbeatOwner } from "@/lib/cron/worker-heartbeat";
import { observeWorkerRun } from "@/lib/cron/worker-observation";
import { NextRequest, NextResponse } from "next/server";

import { processRecurringProjects } from "@/services/recurring-project-worker";

function getAllowedCronTokens(): string[] {
  return [
    process.env.CRON_TOKEN,
    process.env.CRON_SECRET,
    process.env.RECURRING_PROJECTS_SECRET_TOKEN,
  ].filter((value): value is string => Boolean(value));
}

function authorizeCronRequest(
  request: NextRequest,
): { ok: true } | { ok: false; response: NextResponse } {
  const authHeader = request.headers.get("authorization") || "";
  const token = /^Bearer ([\x21-\x7E]+)$/.exec(authHeader)?.[1];
  const allowedTokens = getAllowedCronTokens();

  if (allowedTokens.length === 0) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Cron auth not configured" },
        { status: 500 },
      ),
    };
  }

  if (!token || !allowedTokens.includes(token)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  return { ok: true };
}

function scheduledExecutionEnabled() {
  return (
    process.env.VERCEL_ENV === "production" &&
    process.env.RECURRING_PROJECTS_WORKER_ENABLED === "true"
  );
}

export async function POST(request: NextRequest) {
  try {
    const auth = authorizeCronRequest(request);
    if (!auth.ok) return auth.response;
    const probe = cronAuthShapeProbe("generate-recurring-projects", request);
    if (probe) return probe;

    const heartbeatOwner = workerHeartbeatOwner(request);
    if (heartbeatOwner === "vercel_cron" && !scheduledExecutionEnabled()) {
      return NextResponse.json({
        enabled: false,
        message: "Scheduled recurring generation is paused.",
      });
    }
    return await observeWorkerRun(
      "generate-recurring-projects",
      async () => {
        const startTime = Date.now();
        const result = await processRecurringProjects();
        const executionTime = Date.now() - startTime;

        return NextResponse.json(
          {
            message: "Recurring projects processed",
            processedProjects: result.processedProjects,
            checkedProjects: result.checkedProjects,
            successfulProjects: result.successfulProjects,
            failedParents: result.failedParents,
            createdOccurrences: result.createdOccurrences,
            failedProjects: result.errors.length,
            executionTimeMs: executionTime,
          },
          { status: 200 },
        );
      },
      undefined,
      undefined,
      { heartbeatOwner },
    );
  } catch {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function GET(request: NextRequest) {
  if (request.nextUrl.searchParams.get("status") === "1") {
    const auth = authorizeCronRequest(request);
    if (!auth.ok) return auth.response;
    const probe = cronAuthShapeProbe("generate-recurring-projects", request);
    if (probe) return probe;

    return NextResponse.json({
      message: "Recurring projects cron service is running",
      timestamp: new Date().toISOString(),
      scheduledExecutionEnabled: scheduledExecutionEnabled(),
    });
  }

  return POST(request);
}
