import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

/**
 * Production background jobs are scheduled by Vercel Cron. GitHub schedules
 * that declare `environment: production` wait for approval and are cancelled
 * by the next run, so they never execute unattended.
 */
// Deployment approval controls when this cadence becomes live. The recurring
// route also requires an explicit Production execution flag. The three
// organization and hours jobs are scheduled hourly at distinct minutes; each
// route still checks its own enable flag at run time.
const PRODUCTION_SCHEDULES = [
  { path: "/api/cron/organization-outreach", schedule: "* * * * *" },
  { path: "/api/cron/csf-communications-dispatch", schedule: "* * * * *" },
  { path: "/api/cron/csf-class-workbook-refresh", schedule: "* * * * *" },
  { path: "/api/cron/csf-import-commit", schedule: "* * * * *" },
  { path: "/api/cron/csf-publication-notifications", schedule: "* * * * *" },
  { path: "/api/cron/generate-recurring-projects", schedule: "10 1,13 * * *" },
  { path: "/api/cron/project-feedback-followups", schedule: "17 * * * *" },
  { path: "/api/cron/data-exports", schedule: "*/5 * * * *" },
  { path: "/api/cron/organization-calendar-sync", schedule: "12 * * * *" },
  { path: "/api/cron/organization-sheet-sync", schedule: "27 * * * *" },
  { path: "/api/cron/auto-publish-hours", schedule: "42 * * * *" },
  {
    path: "/api/cron/paper-signup-notifications",
    schedule: "3,13,23,33,43,53 * * * *",
  },
  { path: "/api/cron/ai-moderation", schedule: "5 4 * * *" },
] as const;
// Scheduled by Vercel Cron, with an approval-gated manual workflow kept as the
// fallback.
const SCHEDULED_WITH_MANUAL_FALLBACK = [
  "organization-calendar-sync",
  "organization-sheet-sync",
  "auto-publish-hours",
  "paper-signup-notifications",
  "ai-moderation",
] as const;
const MANUAL_ONLY = ["project-cancellations", "waiver-cleanup"] as const;

// Hard-deleting jobs held until the retention guard lands (SCHED-CLEANUP-HOLD).
const HELD = ["anonymous-cleanup", "paper-scan-cleanup"] as const;

function read(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

const crons = (
  JSON.parse(read("vercel.json")) as {
    crons: Array<{ path: string; schedule: string }>;
  }
).crons;

describe("scheduled Production jobs", () => {
  test("schedules exactly the reviewed jobs at their reviewed cadence", () => {
    expect(crons).toEqual([...PRODUCTION_SCHEDULES]);
  });

  test("the hourly jobs each fire at their own minute", () => {
    const minutes = crons
      .map((cron) => cron.schedule.split(" ")[0])
      .filter((minute) => /^\d+$/.test(minute));
    expect(new Set(minutes).size).toBe(minutes.length);
  });

  for (const job of SCHEDULED_WITH_MANUAL_FALLBACK) {
    test(`${job} keeps a manual fallback that does not schedule itself`, () => {
      const workflow = read(`.github/workflows/${job}.yml`);
      expect(workflow).toContain("workflow_dispatch:");
      expect(workflow).not.toMatch(/^\s+schedule:/m);
      expect(workflow).not.toMatch(/^\s+- cron:/m);
    });
  }

  for (const job of MANUAL_ONLY) {
    test(`${job} stays unscheduled and retains its manual fallback`, () => {
      expect(crons.filter((cron) => cron.path === `/api/cron/${job}`)).toEqual(
        [],
      );

      const workflow = read(`.github/workflows/${job}.yml`);
      expect(workflow).toContain("workflow_dispatch:");
      expect(workflow).not.toMatch(/^\s+schedule:/m);
    });
  }

  for (const job of HELD) {
    test(`${job} stays unscheduled while its retention hold is open`, () => {
      expect(crons.some((cron) => cron.path === `/api/cron/${job}`)).toBe(
        false,
      );

      const workflow = read(`.github/workflows/${job}.yml`);
      expect(workflow).toContain("workflow_dispatch:");
      expect(workflow).not.toMatch(/^\s+schedule:/m);
      expect(workflow).toContain("SCHED-CLEANUP-HOLD");
    });
  }

  test("no GitHub workflow schedules a Production-gated cron call", () => {
    for (const job of [
      ...SCHEDULED_WITH_MANUAL_FALLBACK,
      "generate-recurring-projects",
      ...MANUAL_ONLY,
      ...HELD,
    ]) {
      const workflow = read(`.github/workflows/${job}.yml`);
      if (workflow.includes("environment: production")) {
        expect(workflow).not.toMatch(/^\s+- cron:/m);
      }
    }
  });
});
