import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { NextRequest } from "next/server";

mock.module("server-only", () => ({}));
const reads: {
  table: string;
  column: string;
  options: unknown;
  limit: number;
}[] = [];
let failure = "";
let inflight = 0;
let maximum = 0;
let workerReads = 0;
const providerError = "synthetic-sensitive-provider-diagnostics";
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from: (table: string) => ({
      select: (column: string, options: unknown) => ({
        limit: (limit: number) => ({
          abortSignal: async (signal: AbortSignal) => {
            reads.push({ table, column, options, limit });
            maximum = Math.max(maximum, ++inflight);
            await Promise.resolve();
            inflight--;
            if (signal.aborted) throw new Error(providerError);
            return {
              error: failure === table ? { message: providerError } : null,
            };
          },
        }),
      }),
    }),
  }),
}));

let controlsAvailable = true;
mock.module("@/lib/cron/csf-worker-controls", () => ({
  readCsfWorkerControls: async () => {
    workerReads++;
    return {
      mode: "database",
      available: controlsAvailable,
      workers: {
        communications: false,
        import_commit: false,
        publication_notifications: false,
        scheduled_post_publisher: false,
        workbook_refresh: false,
      },
    };
  },
}));

const { isLocalSupabaseEndpoint } = await import("./status-utils");
const { GET } = await import("./route");

const testEnvironment = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  SUPABASE_SECRET_KEY: "status-fixture-server-secret",
  CRON_TOKEN: "status-fixture-cron-secret",
  AI_MODERATION_WORKER_ENABLED: undefined,
  ORGANIZATION_OUTREACH_WORKER_ENABLED: undefined,
  PAPER_SIGNUP_NOTIFICATION_WORKER_ENABLED: undefined,
  PUBLIC_IMAGE_CLEANUP_ENABLED: undefined,
  CSF_OPERATIONAL_ALERTS_ENABLED: undefined,
};
const originalEnvironment = Object.fromEntries(
  Object.keys(testEnvironment).map((key) => [key, process.env[key]]),
);

function setEnvironment(values: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

beforeEach(() => {
  setEnvironment(testEnvironment);
  failure = "";
  reads.length = 0;
  maximum = 0;
  workerReads = 0;
  controlsAvailable = true;
});
afterEach(() => setEnvironment(originalEnvironment));

describe("status worker configuration readback", () => {
  for (const [name, enabled] of [
    [undefined, false],
    ["false", false],
    ["TRUE", false],
    ["true ", false],
    ["true", true],
  ] as const) {
    test(`returns strict boolean worker flags for ${String(name)}`, async () => {
      setEnvironment({
        AI_MODERATION_WORKER_ENABLED: name,
        ORGANIZATION_OUTREACH_WORKER_ENABLED: name,
        PAPER_SIGNUP_NOTIFICATION_WORKER_ENABLED: name,
        PUBLIC_IMAGE_CLEANUP_ENABLED: name,
        CSF_OPERATIONAL_ALERTS_ENABLED: name,
      });
      const response = await GET(
        new NextRequest("http://127.0.0.1/api/status?deep=0"),
      );
      const serialized = await response.text();
      const result = JSON.parse(serialized);
      const workers = result.checks.filter(
        (check: { name: string }) => check.name === "workers",
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(workers).toHaveLength(1);
      expect(workers[0].details.aiModeration).toBe(enabled);
      expect(workers[0].details.organizationOutreach).toBe(enabled);
      expect(workers[0].details.paperSignupNotifications).toBe(enabled);
      expect(workers[0].details.publicImageCleanup).toBe(enabled);
      expect(workers[0].details.csfOperationalAlerts).toBe(enabled);
      expect(workers[0].details.csfControlMode).toBe("database");
      expect(serialized).not.toContain(testEnvironment.SUPABASE_SECRET_KEY);
      expect(serialized).not.toContain(testEnvironment.CRON_TOKEN);
      expect(serialized).not.toContain("AI_MODERATION_WORKER_ENABLED");
      expect(serialized).not.toContain("ORGANIZATION_OUTREACH_WORKER_ENABLED");
      expect(serialized).not.toContain(
        "PAPER_SIGNUP_NOTIFICATION_WORKER_ENABLED",
      );
      expect(serialized).not.toContain("PUBLIC_IMAGE_CLEANUP_ENABLED");
      expect(serialized).not.toContain("CSF_OPERATIONAL_ALERTS_ENABLED");
    });
  }

  test("unavailable database controls cannot claim a verified disabled posture", async () => {
    controlsAvailable = false;
    const response = await GET(
      new NextRequest("http://127.0.0.1/api/status?deep=0"),
    );
    const result = await response.json();
    const workers = result.checks.find(
      (check: { name: string }) => check.name === "workers",
    );
    expect(workers.state).toBe("fail");
    expect(workers.details).toBeUndefined();
  });
});

test("changing one optional worker flag cannot change the other switches", async () => {
  setEnvironment({ ORGANIZATION_OUTREACH_WORKER_ENABLED: "true" });
  const response = await GET(
    new NextRequest("http://127.0.0.1/api/status?deep=0"),
  );
  const result = await response.json();
  expect(
    result.checks.find((item: { name: string }) => item.name === "workers")
      .details,
  ).toMatchObject({
    organizationOutreach: true,
    aiModeration: false,
    paperSignupNotifications: false,
  });
});

describe("status endpoint local Supabase detection", () => {
  test("accepts isolated localhost stacks on arbitrary ports", () => {
    expect(isLocalSupabaseEndpoint("http://127.0.0.1:56351")).toBe(true);
    expect(isLocalSupabaseEndpoint("http://localhost:65432")).toBe(true);
  });

  test("rejects hosted, malformed, and localhost-lookalike endpoints", () => {
    expect(isLocalSupabaseEndpoint("https://example.supabase.co")).toBe(false);
    expect(isLocalSupabaseEndpoint("https://localhost.example.com:54321")).toBe(
      false,
    );
    expect(isLocalSupabaseEndpoint("not a URL")).toBe(false);
  });
});

const deepRequest = () => new NextRequest("http://127.0.0.1/api/status?deep=1");
test("deep status checks each relation once with a bounded, bodyless probe and no full counts", async () => {
  const response = await GET(deepRequest());
  expect(response.status).toBe(200);
  expect((await response.json()).status).toBe("operational");
  expect(reads.map((item) => item.table)).toEqual([
    "projects",
    "project_signups",
    "organization_calendar_syncs",
    "organization_sheet_syncs",
    "project_cancellation_jobs",
    "waiver_signatures",
    "certificates",
  ]);
  for (const item of reads) {
    expect(item.options).toEqual({ head: true });
    expect(item.limit).toBe(1);
    expect(item.column).toBe(
      item.table === "organization_calendar_syncs" ? "organization_id" : "id",
    );
  }
  expect(maximum).toBe(3);
  expect(workerReads).toBe(1);
});
test("provider errors stay private, deep failures degrade, connectivity failures return 503", async () => {
  failure = "waiver_signatures";
  const deep = await GET(deepRequest());
  expect(deep.status).toBe(200);
  const summary = await deep.json();
  expect(summary.status).toBe("degraded");
  expect(summary.checks[3].details.tableStates.waiver_signatures.state).toBe(
    "fail",
  );
  expect(JSON.stringify(summary)).not.toContain(providerError);
  reads.length = 0;
  failure = "projects";
  const down = await GET(deepRequest());
  expect(down.status).toBe(503);
  expect(await down.text()).not.toContain(providerError);
  expect(reads).toHaveLength(1);
});
test("missing configuration prevents provider calls and never returns the names of missing secrets", async () => {
  setEnvironment({ SUPABASE_SECRET_KEY: undefined });
  const response = await GET(deepRequest());
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("SUPABASE_SECRET_KEY");
  expect(reads).toHaveLength(0);
  expect(workerReads).toBe(0);
});
