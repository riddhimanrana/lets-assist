import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { NextRequest } from "next/server";
mock.module("server-only", () => ({}));
let executions = 0;
let owner: string | undefined;
let observations = 0;
mock.module("@/services/recurring-project-worker", () => ({
  processRecurringProjects: async () => {
    executions++;
    return {
      processedProjects: 0,
      checkedProjects: 0,
      successfulProjects: 0,
      failedParents: 0,
      createdOccurrences: 0,
      errors: [],
    };
  },
}));
mock.module("@/lib/cron/worker-observation", () => ({
  observeWorkerRun: async (
    worker: string,
    operation: () => Promise<Response>,
    _classifier: unknown,
    _deps: unknown,
    options?: { heartbeatOwner?: string },
  ) => {
    owner = options?.heartbeatOwner;
    expect(worker).toBe("generate-recurring-projects");
    observations++;
    return operation();
  },
}));
const { GET, POST } = await import("./route");
const keys = [
  "CRON_TOKEN",
  "CRON_SECRET",
  "RECURRING_PROJECTS_SECRET_TOKEN",
  "RECURRING_PROJECTS_WORKER_ENABLED",
  "VERCEL_ENV",
] as const;
const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
afterAll(() => {
  for (const key of keys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});
beforeEach(() => {
  keys.forEach((key) => delete process.env[key]);
  process.env.CRON_TOKEN = "fictional-recurring-cron";
  executions = 0;
  observations = 0;
  owner = undefined;
});
function request(authorization: string, status = false) {
  return new NextRequest(
    `http://127.0.0.1/api/cron/generate-recurring-projects${status ? "?status=1" : ""}`,
    { headers: { authorization } },
  );
}
test("malformed bearer credentials cannot invoke recurring work or read status", async () => {
  for (const authorization of [
    "fictional-recurring-cron",
    "bearer fictional-recurring-cron",
    "Bearer  fictional-recurring-cron",
    "Bearer fictional-recurring-cron extra",
  ]) {
    expect((await POST(request(authorization))).status).toBe(401);
    expect((await GET(request(authorization, true))).status).toBe(401);
  }
  expect(executions).toBe(0);
  expect(observations).toBe(0);
});
test("exact bearer requests execute once, while an authenticated status read does no work", async () => {
  expect(
    (await GET(request("Bearer fictional-recurring-cron", true))).status,
  ).toBe(200);
  expect(observations).toBe(0);
  expect((await POST(request("Bearer fictional-recurring-cron"))).status).toBe(
    200,
  );
  expect(executions).toBe(1);
  expect(observations).toBe(1);
});

function vercelRequest(
  method = "GET",
  token = "fictional-recurring-cron",
  search = "",
) {
  return new NextRequest(
    `http://localhost/api/cron/generate-recurring-projects${search}`,
    {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "user-agent": "vercel-cron/1.0",
      },
    },
  );
}

test.each([
  ["production", undefined],
  ["production", "false"],
  ["production", "TRUE"],
  ["preview", "true"],
])(
  "scheduled GET is paused without the exact Production switch (%s, %s)",
  async (environment, flag) => {
    process.env.VERCEL_ENV = environment;
    if (flag !== undefined)
      process.env.RECURRING_PROJECTS_WORKER_ENABLED = flag;
    const response = await GET(vercelRequest());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ enabled: false });
    expect(response.headers.has("x-lets-assist-worker-completion")).toBe(false);
    expect(observations).toBe(0);
    expect(executions).toBe(0);
  },
);

test("a scheduled invocation authenticates before returning paused status", async () => {
  expect((await GET(vercelRequest("GET", "wrong"))).status).toBe(401);
  expect(observations).toBe(0);
  expect(executions).toBe(0);
});

test("the switched-on Production schedule executes once with Vercel heartbeat ownership", async () => {
  process.env.VERCEL_ENV = "production";
  process.env.RECURRING_PROJECTS_WORKER_ENABLED = "true";
  expect((await GET(vercelRequest())).status).toBe(200);
  expect(executions).toBe(1);
  expect(observations).toBe(1);
  expect(owner).toBe("vercel_cron");
});

test("paused scheduled execution leaves authenticated manual POST and legacy manual GET available", async () => {
  process.env.VERCEL_ENV = "production";
  for (const [handler, req] of [
    [POST, vercelRequest("POST")],
    [GET, request("Bearer fictional-recurring-cron")],
  ] as const) {
    expect((await handler(req)).status).toBe(200);
    expect(owner).toBe("manual");
  }
  expect(executions).toBe(2);
});

test("the status probe reports the effective switch without recording a run", async () => {
  process.env.VERCEL_ENV = "production";
  for (const enabled of [false, true]) {
    process.env.RECURRING_PROJECTS_WORKER_ENABLED = String(enabled);
    const res = await GET(
      vercelRequest("GET", "fictional-recurring-cron", "?status=1"),
    );
    expect((await res.json()).scheduledExecutionEnabled).toBe(enabled);
  }
  expect(observations).toBe(0);
  expect(executions).toBe(0);
});
