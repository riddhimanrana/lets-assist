import { beforeEach, expect, mock, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";
import type { AuthUser } from "@/lib/supabase/types";

const viewer: AuthUser = {
  id: "viewer",
  email: "viewer@example.test",
  phone: null,
  role: "authenticated",
  app_metadata: null,
  user_metadata: { full_name: "Fallback" },
};
type Table = "profiles" | "certificates" | "project_signups";
let tables: Record<Table, Array<Record<string, unknown>>>;
let fail: (table: Table, cursor: string | undefined) => boolean;
let requests: Array<{ table: Table; params: URLSearchParams; exact: boolean }>;
let arrivals: number[];
const db = createClient("https://fixture.invalid", "synthetic", {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  global: {
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        const table = url.pathname.split("/").at(-1) as Table;
        const params = url.searchParams;
        const exact =
          new Headers(init?.headers).get("prefer")?.includes("count=exact") ??
          false;
        requests.push({ table, params, exact });
        await new Promise((resolve) => setTimeout(resolve, 0));
        arrivals.push(requests.length);
        const cursor = params.get("id")?.replace(/^gt\./, "");
        if (fail(table, cursor))
          return Response.json(
            { code: "42501", message: "unavailable" },
            { status: 403 },
          );
        const rows = tables[table].filter(
          (row) => !cursor || table === "profiles" || String(row.id) > cursor,
        );
        const page = rows.slice(0, Number(params.get("limit") ?? 500));
        return Response.json(page, {
          headers: {
            "Content-Range":
              (page.length ? "0-" + (page.length - 1) : "*") +
              "/" +
              (exact ? rows.length : "*"),
          },
        });
      },
      { preconnect: () => {} },
    ),
  },
});
mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/server", () => ({ createClient: async () => db }));
const { loadVolunteerDashboardData } = await import("./dashboard-data");

function certificate(index: number) {
  return {
    id: String(index).padStart(5, "0"),
    type: "verified",
    event_start: "2026-04-01T12:00Z",
    event_end: "2026-04-01T14:00Z",
    issued_at: "2026-04-02T01:00Z",
    project_id: "shared",
    credited_minutes: 30,
    organization_name: "Synthetic",
    description: "never expose",
    projects: {
      project_timezone: "America/New_York",
      organizations: {
        name: "Synthetic",
        logo_url: "https://example.test/logo.png",
      },
    },
  };
}
beforeEach(() => {
  tables = {
    profiles: [
      { id: viewer.id, full_name: "Volunteer", volunteer_goals: null },
    ],
    certificates: [],
    project_signups: [],
  };
  requests = [];
  arrivals = [];
  fail = () => false;
});

test("reads all three resources concurrently with narrow owner-scoped queries", async () => {
  tables.certificates.push(certificate(1));
  const data = await loadVolunteerDashboardData(viewer);
  expect(requests).toHaveLength(3);
  expect(arrivals[0]).toBe(3);
  for (const { table, params } of requests) {
    expect(params.get(table === "profiles" ? "id" : "user_id")).toBe(
      "eq.viewer",
    );
    expect(params.get("select")).not.toContain("*");
    expect(params.has("volunteer_email")).toBe(false);
  }
  expect(data.uiCertificates[0]).not.toHaveProperty("description");
  expect(data.uiCertificates[0].projects).toEqual({
    project_timezone: "America/New_York",
  });
  expect(data.goals).toBeNull();
  expect(data.sessionsUnavailable).toBe(false);
});
test("continues past the API row ceiling and counts each project once", async () => {
  tables.certificates = Array.from({ length: 1001 }, (_, i) => certificate(i));
  tables.certificates.push({
    ...certificate(1001),
    type: "self-reported",
    credited_minutes: null,
    project_id: null,
  });
  const data = await loadVolunteerDashboardData(viewer);
  expect(data.uiCertificates).toHaveLength(1002);
  expect(data.statistics.totalHours).toBe(500.5);
  expect(data.selfReportedHours).toBe(2);
  expect(data.statistics.totalProjects).toBe(1);
  expect(data.statistics.organizations[0].projects).toBe(1);
  expect(
    requests
      .filter((r) => r.table === "certificates")
      .map((r) => [r.params.get("id"), r.exact]),
  ).toEqual([
    [null, true],
    ["gt.00499", false],
    ["gt.00999", false],
  ]);
});
test("never exports a partial history on an unavailable page or a stalled cursor", async () => {
  tables.certificates = Array.from({ length: 501 }, (_, i) => certificate(i));
  fail = (table, cursor) => table === "certificates" && !!cursor;
  await expect(loadVolunteerDashboardData(viewer)).rejects.toThrow(
    "complete volunteer",
  );
  fail = () => false;
  tables.certificates[500] = certificate(499);
  await expect(loadVolunteerDashboardData(viewer)).rejects.toThrow(
    "complete volunteer",
  );
});
test("optional failures do not masquerade as an empty schedule or empty goals", async () => {
  fail = (table) => table !== "certificates";
  const data = await loadVolunteerDashboardData(viewer);
  expect(data.goals).toBeUndefined();
  expect(data.profileIdentity.name).toBe("Fallback");
  expect(data.sessionsUnavailable).toBe(true);
  expect(data.statistics.totalHours).toBe(0);
});
test("upcoming slots use the project zone including multi-day dates and omit cancellations", async () => {
  const project = {
    id: "sample",
    title: "Cleanup",
    status: "active",
    event_type: "multiDay",
    project_timezone: "Asia/Tokyo",
    schedule: {
      multiDay: [
        {
          date: "2099-04-02",
          slots: [{ startTime: "00:30", endTime: "02:00" }],
        },
      ],
    },
  };
  tables.project_signups = [
    {
      id: "a",
      schedule_id: "2099-04-02-0-0",
      status: "pending",
      projects: project,
    },
    {
      id: "b",
      schedule_id: "2099-04-02-0-0",
      status: "approved",
      projects: { ...project, status: "cancelled" },
    },
  ];
  const data = await loadVolunteerDashboardData(viewer);
  expect(data.upcomingSessions).toHaveLength(1);
  expect(
    new Date(data.upcomingSessions[0].sessionStartTime).toISOString(),
  ).toBe("2099-04-01T15:30:00.000Z");
  expect(data.upcomingSessions[0].sessionDisplayName).toContain("Apr 2, 2099");
});

test("a concurrent deletion restarts only the affected history from a fresh count", async () => {
  tables.certificates = Array.from({ length: 501 }, (_, i) => certificate(i));
  fail = (table, cursor) => {
    if (table === "certificates" && cursor) tables.certificates.pop();
    return false;
  };
  const data = await loadVolunteerDashboardData(viewer);
  expect(data.uiCertificates).toHaveLength(500);
  expect(
    requests.filter((r) => r.table === "certificates").map((r) => r.exact),
  ).toEqual([true, false, true]);
  expect(requests.filter((r) => r.table !== "certificates")).toHaveLength(2);
});
test("a moving history can restart only once", async () => {
  tables.certificates = Array.from({ length: 501 }, (_, i) => certificate(i));
  fail = (table, cursor) => {
    if (table === "certificates")
      tables.certificates = cursor
        ? []
        : Array.from({ length: 501 }, (_, i) => certificate(i));
    return false;
  };
  await expect(loadVolunteerDashboardData(viewer)).rejects.toThrow(
    "complete volunteer",
  );
  expect(requests.filter((r) => r.table === "certificates")).toHaveLength(4);
});

test("the chart assigns verified hours to the local service month, independent of issue time", async () => {
  const now = new Date();
  const serviceMonth = new Date(
    Date.UTC(now.getFullYear(), now.getMonth() - 1, 1),
  );
  const instant = new Date(serviceMonth.getTime() - 3_600_000).toISOString();
  tables.certificates = [
    {
      ...certificate(1),
      event_start: instant,
      issued_at: "2000-01-01T18:00:00Z",
      projects: { project_timezone: "Asia/Tokyo", organizations: null },
    },
    { ...certificate(2), type: "self-reported", event_start: instant },
  ];
  const data = await loadVolunteerDashboardData(viewer);
  expect(data.statistics.recentActivity.map((item) => item.hours)).toEqual([
    0, 0, 0, 0, 0.5, 0,
  ]);
});

test("the dashboard never upgrades unrecognized and personal records from a stored flag", async () => {
  tables.certificates = [
    { ...certificate(1), type: "unexpected", is_certified: true },
    { ...certificate(2), type: "self-reported", is_certified: true },
    { ...certificate(3), type: "self-reported", is_certified: false },
    { ...certificate(4), type: "verified", is_certified: true },
  ];
  const data = await loadVolunteerDashboardData(viewer);
  expect(data.statistics.totalHours).toBe(0.5);
  expect(
    data.uiCertificates.map((row) => [
      row.is_certified,
      row.isUnrecognized,
      row.canDelete,
    ]),
  ).toEqual([
    [false, true, false],
    [false, false, false],
    [false, false, true],
    [true, false, false],
  ]);
});
