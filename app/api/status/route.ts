import { NextRequest, NextResponse } from "next/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { readCsfWorkerControls } from "@/lib/cron/csf-worker-controls";
import { isLocalSupabaseEndpoint } from "./status-utils";

type CheckState = "pass" | "warn" | "fail";

type StatusCheck = {
  name: string;
  state: CheckState;
  critical: boolean;
  durationMs: number;
  message: string;
  details?: Record<string, unknown>;
};

function isDeepCheckEnabled(request: NextRequest): boolean {
  const value = request.nextUrl.searchParams.get("deep");
  if (!value) return false;

  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

async function runCheck(
  name: string,
  critical: boolean,
  fn: () => Promise<Omit<StatusCheck, "name" | "critical" | "durationMs">>,
): Promise<StatusCheck> {
  const started = Date.now();

  try {
    const result = await fn();
    return {
      name,
      critical,
      durationMs: Date.now() - started,
      ...result,
    };
  } catch {
    return {
      name,
      critical,
      state: "fail",
      durationMs: Date.now() - started,
      message: "The service check could not be completed.",
    };
  }
}

async function checkEnvironment(): Promise<StatusCheck> {
  return runCheck("environment", true, async () => {
    const required = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"];
    const missing = required.filter((key) => !process.env[key]);
    const hasCronSecret = Boolean(
      process.env.CRON_TOKEN ??
      process.env.CRON_SECRET ??
      process.env.RECURRING_PROJECTS_SECRET_TOKEN,
    );

    if (
      missing.length > 0 ||
      (!hasCronSecret && process.env.NODE_ENV !== "development")
    ) {
      return {
        state: "fail",
        message: "Required environment variables are missing",
      };
    }

    const configuredSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    const isLocalSupabaseUrl = isLocalSupabaseEndpoint(configuredSupabaseUrl);

    if (process.env.NODE_ENV === "development" && !isLocalSupabaseUrl) {
      return {
        state: "warn",
        message: "Development mode is configured to a non-local Supabase URL",
      };
    }

    if (!hasCronSecret) {
      return {
        state: "warn",
        message: "Local background-job secret is not configured",
        details: { missingCronSecret: true },
      };
    }

    return {
      state: "pass",
      message: "Required environment variables are configured",
    };
  });
}

// Confirm each relation is reachable without fetching a row or counting the
// entire table. The public response never includes a provider error or a URL.
async function canRead(
  db: ReturnType<typeof getAdminClient>,
  table: string,
  signal: AbortSignal,
) {
  if (signal.aborted) return false;
  try {
    const field =
      table === "organization_calendar_syncs" ? "organization_id" : "id";
    const { error } = await db
      .from(table)
      .select(field, { head: true })
      .limit(1)
      .abortSignal(signal);
    return !error;
  } catch {
    return false;
  }
}

async function checkDatabase(signal: AbortSignal): Promise<StatusCheck> {
  return runCheck("database", true, async () => {
    if (!(await canRead(getAdminClient(), "projects", signal)))
      return { state: "fail", message: "Database connectivity check failed" };
    return {
      state: "pass",
      message: "Database connectivity check passed",
      details: { projectsCountApprox: null },
    };
  });
}

async function checkWorkerConfiguration(): Promise<StatusCheck> {
  return runCheck("workers", false, async () => {
    const csf = await readCsfWorkerControls();
    if (!csf.available) {
      return {
        state: "fail",
        message: "CSF worker configuration unavailable; processing is disabled",
      };
    }
    const workerFlags = {
      aiModeration: process.env.AI_MODERATION_WORKER_ENABLED === "true",
      autoPublishHours: process.env.AUTO_PUBLISH_ENABLED === "true",
      csfCommunications: csf.workers.communications,
      csfImportCommit: csf.workers.import_commit,
      csfOperationalAlerts:
        process.env.CSF_OPERATIONAL_ALERTS_ENABLED === "true",
      csfPublicationNotifications: csf.workers.publication_notifications,
      csfScheduledPostPublisher: csf.workers.scheduled_post_publisher,
      csfWorkbookRefresh: csf.workers.workbook_refresh,
      organizationCalendarSync:
        process.env.ORG_CALENDAR_SYNC_WORKER_ENABLED !== "false",
      organizationOutreach:
        process.env.ORGANIZATION_OUTREACH_WORKER_ENABLED === "true",
      organizationSheetSync:
        process.env.ORG_SHEET_SYNC_WORKER_ENABLED === "true",
      paperSignupNotifications:
        process.env.PAPER_SIGNUP_NOTIFICATION_WORKER_ENABLED === "true",
      projectCancellationWorker:
        process.env.PROJECT_CANCELLATION_WORKER_ENABLED === "true",
      publicImageCleanup: process.env.PUBLIC_IMAGE_CLEANUP_ENABLED === "true",
    };

    const enabledWorkers = Object.entries(workerFlags)
      .filter(([, enabled]) => enabled)
      .map(([name]) => name);

    if (enabledWorkers.length === 0) {
      return {
        state: "warn",
        message: "All background workers are disabled",
        details: { ...workerFlags, csfControlMode: csf.mode },
      };
    }

    return {
      state: "pass",
      message: `${enabledWorkers.length} worker(s) enabled`,
      details: { ...workerFlags, csfControlMode: csf.mode },
    };
  });
}

async function checkTablesDeep(signal: AbortSignal): Promise<StatusCheck> {
  return runCheck("tables-deep", false, async () => {
    const supabase = getAdminClient();
    const tables = [
      "project_signups",
      "organization_calendar_syncs",
      "organization_sheet_syncs",
      "project_cancellation_jobs",
      "waiver_signatures",
      "certificates",
    ];

    // The database check just covered projects. Probe the remaining tables
    // three at a time under one deadline, preserving the response order.
    const tableStates: Record<string, { state: CheckState }> = {
      projects: { state: "pass" },
    };
    let failedCount = 0;
    for (let i = 0; i < tables.length; i += 3) {
      const group = tables.slice(i, i + 3);
      const results = await Promise.all(
        group.map((table) => canRead(supabase, table, signal)),
      );
      for (const [index, table] of group.entries()) {
        if (!results[index]) failedCount++;
        tableStates[table] = { state: results[index] ? "pass" : "fail" };
      }
    }

    if (failedCount > 0) {
      return {
        state: "warn",
        message: `${failedCount} table check(s) failed`,
        details: { tableStates },
      };
    }

    return {
      state: "pass",
      message: "All deep table checks passed",
      details: { tableStates },
    };
  });
}

export async function GET(request: NextRequest) {
  const started = Date.now();
  const deep = isDeepCheckEnabled(request);

  const envCheck = await checkEnvironment();
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
  const skipped = (name: string, critical: boolean): StatusCheck => ({
    name,
    critical,
    state: "fail",
    durationMs: 0,
    message: "Skipped because required environment variables are missing",
  });
  const [database, workers] =
    envCheck.state === "fail"
      ? [skipped("database", true), skipped("workers", false)]
      : await Promise.all([checkDatabase(signal), checkWorkerConfiguration()]);
  const checks = [envCheck, database, workers];
  if (deep && database.state === "pass")
    checks.push(await checkTablesDeep(signal));

  const criticalFailure = checks.some(
    (check) => check.critical && check.state === "fail",
  );
  const hasNonPass = checks.some((check) => check.state !== "pass");

  const status = criticalFailure
    ? "outage"
    : hasNonPass
      ? "degraded"
      : "operational";

  const responseStatus = criticalFailure ? 503 : 200;

  return NextResponse.json(
    {
      service: "lets-assist",
      status,
      timestamp: new Date().toISOString(),
      environment:
        process.env.VERCEL_ENV || process.env.NODE_ENV || "development",
      uptimeSeconds: Math.round(process.uptime()),
      version:
        process.env.LETS_ASSIST_BUILD_SHA ||
        process.env.VERCEL_GIT_COMMIT_SHA ||
        null,
      deep,
      checks,
      durationMs: Date.now() - started,
    },
    {
      status: responseStatus,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

export async function HEAD(request: NextRequest) {
  const response = await GET(request);

  return new NextResponse(null, {
    status: response.status,
    headers: response.headers,
  });
}
