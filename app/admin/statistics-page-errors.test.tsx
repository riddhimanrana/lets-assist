import { beforeEach, describe, expect, mock, test } from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

let isAdmin = true;
let adminChecks = 0;
let scheduleActors: string[] = [];
let modeReads = 0;
let reads = 0;
let reportResult: { data?: Record<string, number>; error?: string };
let moderationResult: { data?: Record<string, number>; error?: string };

const queueCalls: unknown[][] = [];
let queueFailure = false;
mock.module("next/navigation", () => ({
  redirect(path: string) {
    throw new Error(`REDIRECT:${path}`);
  },
}));
mock.module("./actions", () => ({
  checkSuperAdmin: async () => {
    adminChecks++;
    return { isAdmin, userId: "fixture-admin" };
  },
}));
mock.module("./components/OverviewRefresh", () => ({
  OverviewRefresh: () => null,
}));
mock.module("@/lib/home/landing-demo-mode", () => ({
  readLandingDemoMode: async () => {
    modeReads++;
    return { enabled: false };
  },
}));
mock.module("./components/LandingDemoControl", () => ({
  LandingDemoControl: () => <div>LANDING_DEMO_CONTROL</div>,
}));
mock.module("./server/queue-snapshot", () => ({
  readAdminQueueSnapshot: async (actor: string) => {
    expect(actor).toBe("fixture-admin");
    reads += 1;
    const error = moderationResult.error || reportResult.error;
    return error
      ? { error }
      : {
          data: {
            moderation: moderationResult.data,
            reports: reportResult.data,
          },
        };
  },
}));
mock.module("./moderation/server/queue-page", () => ({
  readModerationPage: async (...args: unknown[]) => {
    reads += 1;
    queueCalls.push(args);
    return queueFailure
      ? { error: "Cannot load queue." }
      : { data: [], hasMore: false };
  },
}));
mock.module("./server/project-schedule-health-read", () => ({
  readProjectScheduleHealth: async (actor: string) => {
    scheduleActors.push(actor);
    return { data: [] };
  },
}));
mock.module("./components/ProjectScheduleHealth", () => ({
  ProjectScheduleHealth: () => null,
}));
mock.module("./components/OverviewTab", () => ({
  OverviewTab: ({ afterHeader }: { afterHeader?: React.ReactNode }) => (
    <div>SUCCESSFUL_OVERVIEW{afterHeader}</div>
  ),
}));
mock.module("./moderation/ModerationDashboardWrapper", () => ({
  default: () => <div>SUCCESSFUL_MODERATION</div>,
}));

const { default: overviewRoute } = await import("./page");
const overview = () => overviewRoute({ searchParams: Promise.resolve({}) });
const { default: moderationPage } = await import("./moderation/page");
const moderation = (queue?: string | string[]) =>
  moderationPage({ searchParams: Promise.resolve({ queue }) });

beforeEach(() => {
  isAdmin = true;
  adminChecks = 0;
  scheduleActors = [];
  modeReads = 0;
  reads = 0;
  queueCalls.length = 0;
  queueFailure = false;
  reportResult = {
    data: { total: 0, pending: 0, resolved: 0, highPriority: 0, recentWeek: 0 },
  };
  moderationResult = {
    data: { total: 0, pending: 0, pendingFlags: 0, pendingReports: 0 },
  };
});

describe("admin statistics page error boundaries", () => {
  for (const [name, page, success] of [
    ["overview", overview, "SUCCESSFUL_OVERVIEW"],
    ["moderation", moderation, "SUCCESSFUL_MODERATION"],
  ] as const) {
    for (const source of ["reports", "moderation"] as const) {
      test(`${name} shows the existing load error when ${source} statistics fail`, async () => {
        const error = `Unable to load ${source === "reports" ? "report" : "moderation"} statistics. Please try again.`;
        if (source === "reports") reportResult = { error };
        else moderationResult = { error };

        const html = renderToStaticMarkup(await page());
        expect(html).toContain(error);
        expect(html).toContain("Error loading");
        expect(html).not.toContain(success);
        expect(html).not.toContain("All clear");
        if (name === "overview") expect(html).toContain("LANDING_DEMO_CONTROL");
      });
    }

    test(`${name} still renders a successfully empty snapshot`, async () => {
      const html = renderToStaticMarkup(await page());
      expect(html).toContain(success);
      expect(html).not.toContain("Error loading");
      if (name === "overview") expect(html).toContain("LANDING_DEMO_CONTROL");
    });

    test(`${name} redirects an unauthorized actor before any queue read`, async () => {
      isAdmin = false;
      await expect(page()).rejects.toThrow("REDIRECT:/not-found");
      expect(reads).toBe(0);
      expect(scheduleActors).toEqual([]);
      expect(modeReads).toBe(0);
    });
  }
});

test("the overview uses one bounded queue read and no detailed queues", async () => {
  await overview();
  expect(reads).toBe(1);
  expect(adminChecks).toBe(1);
  expect(modeReads).toBe(1);
  expect(scheduleActors).toEqual(["fixture-admin"]);
  expect(queueCalls).toEqual([]);
});

test("a failed queue cannot be reported as an empty success", async () => {
  queueFailure = true;
  const html = renderToStaticMarkup(await moderation());
  expect(html).toContain("Cannot load queue.");
  expect(html).not.toContain("SUCCESSFUL_MODERATION");
});

for (const [value, tab, filter] of [
  ["flagged", "flagged", "pending"],
  ["under_review", "reports", "under_review"],
  ["escalated", "reports", "escalated"],
  ["invalid", "reports", "pending"],
  [["flagged", "escalated"], "reports", "pending"],
] as const) {
  test(
    "queue link " + String(value) + " selects only reviewed filters",
    async () => {
      const page = await moderation(
        typeof value === "string" ? value : [...value],
      );
      expect(page.props.initialTab).toBe(tab);
      expect(page.props.initialReportFilter).toBe(filter);
      expect(queueCalls).toEqual([
        ["fixture-admin", "flags", "pending", 0],
        ["fixture-admin", "reports", filter, 0],
      ]);
    },
  );
}

function landingControlReads(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(landingControlReads);
  if (
    !React.isValidElement<{
      children?: unknown;
      afterHeader?: unknown;
      readVersion?: string;
    }>(value)
  )
    return [];
  const keys =
    typeof value.type === "function" && value.type.name === "LandingDemoControl"
      ? [String(value.props.readVersion)]
      : [];
  return [
    ...keys,
    ...landingControlReads(value.props.afterHeader),
    ...landingControlReads(value.props.children),
  ];
}

test("every authoritative overview read identifies freshness independently of its repeated mode", async () => {
  for (const failed of [false, true]) {
    reportResult = failed ? { error: "Unavailable" } : { data: {} };
    const first = landingControlReads(await overview());
    const refreshed = landingControlReads(await overview());
    expect(first).toHaveLength(1);
    expect(refreshed).toHaveLength(1);
    expect(first[0]).toMatch(/^[a-f0-9-]{36}$/);
    expect(refreshed[0]).not.toBe(first[0]);
  }
});

test("existing inbox destinations resolve to their queues after authorization, before any overview reads", async () => {
  for (const [tab, route] of [
    ["trusted-members", "/admin/trusted-members"],
    ["reports", "/admin/moderation"],
    ["flagged", "/admin/moderation?queue=flagged"],
  ]) {
    await expect(
      overviewRoute({ searchParams: Promise.resolve({ tab }) }),
    ).rejects.toThrow("REDIRECT:" + route);
  }
  expect(reads).toBe(0);
  isAdmin = false;
  await expect(
    overviewRoute({
      searchParams: Promise.resolve({ tab: "trusted-members" }),
    }),
  ).rejects.toThrow("REDIRECT:/not-found");
});
test("unknown or repeated tab values remain on the overview", async () => {
  for (const tab of [
    ["reports", "flagged"],
    "https://example.test",
    "constructor",
  ]) {
    await overviewRoute({ searchParams: Promise.resolve({ tab }) });
  }
  expect(reads).toBe(3);
});
