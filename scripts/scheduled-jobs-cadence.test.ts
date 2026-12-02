import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

/**
 * Production background jobs are scheduled by Vercel Cron. GitHub schedules
 * that declare `environment: production` wait for approval and are cancelled
 * by the next run, so they never execute unattended.
 */
// The recurring route also requires an explicit Production execution flag.
// Deployment approval controls when this cadence becomes live.
const PRODUCTION_SCHEDULES = [
  { path: "/api/cron/csf-communications-dispatch", schedule: "* * * * *" },
  { path: "/api/cron/csf-class-workbook-refresh", schedule: "* * * * *" },
  { path: "/api/cron/csf-import-commit", schedule: "* * * * *" },
  { path: "/api/cron/csf-publication-notifications", schedule: "* * * * *" },
  { path: "/api/cron/generate-recurring-projects", schedule: "10 1,13 * * *" },
  { path: "/api/cron/project-feedback-followups", schedule: "17 * * * *" },
  { path: "/api/cron/data-exports", schedule: "*/5 * * * *" },
] as const;
const MANUAL_ONLY = [
  "paper-signup-notifications",
  "project-cancellations",
  "organization-calendar-sync",
  "organization-sheet-sync",
  "auto-publish-hours",
  "waiver-cleanup",
  "ai-moderation",
] as const;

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
