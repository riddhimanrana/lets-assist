import { expect, test } from "bun:test";
import {
  organizationProjectList,
  organizationProjectNotes,
  organizationProjectTime,
  type OrganizationProject,
} from "./project-list";

const now = new Date("2026-12-09T16:30:00Z");
function project(
  id: string,
  changes: Partial<OrganizationProject> = {},
): OrganizationProject {
  return {
    id,
    title: id,
    location: "Local volunteer center",
    creator_id: "creator",
    organization_id: "club",
    visibility: "public",
    status: "upcoming",
    pause_signups: false,
    project_timezone: "America/Los_Angeles",
    event_type: "oneTime",
    schedule: {
      oneTime: {
        date: "2026-12-09",
        startTime: "09:00",
        endTime: "11:00",
        volunteers: 12,
      },
    },
    created_at: "2026-12-01T00:00:00Z",
    ...changes,
  };
}

test("sorts by the actual shift in its time zone and keeps input untouched", () => {
  const input = [
    project("later", { project_timezone: "Pacific/Honolulu" }),
    project("cancelled", { status: "cancelled" }),
    project("finished", { project_timezone: "Europe/London" }),
    project("soon"),
    project("now", { project_timezone: "America/Denver" }),
  ];
  const sorted = organizationProjectList(input, now);
  expect(sorted.map((row) => [row.project.id, row.status])).toEqual([
    ["now", "in-progress"],
    ["soon", "upcoming"],
    ["later", "upcoming"],
    ["finished", "completed"],
    ["cancelled", "cancelled"],
  ]);
  expect(input[0].id).toBe("later");
  expect(organizationProjectTime(sorted[1])).toMatch(
    /Dec 9, 2026.*9:00.*AM.*PST/u,
  );
});

test("shows a date range for a multi-day event even when days are out of order", () => {
  const slot = { startTime: "09:00", endTime: "11:00", volunteers: 2 };
  const [row] = organizationProjectList(
    [
      project("school", {
        event_type: "multiDay",
        schedule: {
          multiDay: [
            { date: "2026-12-11", slots: [slot] },
            { date: "2026-12-08", slots: [slot] },
          ],
        },
      }),
    ],
    now,
  );
  expect(row.status).toBe("in-progress");
  expect(organizationProjectTime(row)).toMatch(/Dec 8.*11, 2026/u);
});

test("no invented dates for invalid schedules and no loss of access labels", () => {
  const bad = project("bad", {
    visibility: "unlisted",
    pause_signups: true,
    event_type: "multiDay",
    schedule: { multiDay: [{ date: "2026-15-80", slots: [] }] },
  });
  const rows = organizationProjectList([bad, project("valid")], now);
  expect(rows[1].project.id).toBe("bad");
  expect(organizationProjectTime(rows[1])).toBeNull();
  expect(organizationProjectNotes(bad)).toBe("Unlisted · Signups paused");
  expect(
    organizationProjectNotes(
      project("members", { visibility: "organization_only" }),
    ),
  ).toBe("Members only");
});
