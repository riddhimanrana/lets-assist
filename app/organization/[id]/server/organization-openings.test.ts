import { beforeEach, expect, test, mock } from "bun:test";
import type { OrganizationProject } from "@/lib/organization/project-list";

const calls: {
  p_organization_id: string;
  p_viewer_id: string;
  p_project_ids: string[];
}[] = [];
let partial = false;
mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    rpc: async (name: string, args: (typeof calls)[number]) => {
      expect(name).toBe("project_occupancy_for_visible_projects");
      calls.push(args);
      return {
        data: args.p_project_ids
          .slice(partial ? 1 : 0)
          .map((project_id, i) => ({
            project_id,
            slots_filled: i + 2,
            slots_filled_by_schedule: { oneTime: i + 2 },
          })),
        error: null,
      };
    },
  }),
}));
const { withOrganizationOpenings } = await import("./organization-openings");

const now = new Date("2027-01-02T11:00:00Z");
const actor = {
  viewerId: "manager",
  role: "admin",
  organizationId: "club",
  overview: false,
};
function project(
  n: number,
  overrides: Partial<OrganizationProject> = {},
): OrganizationProject {
  return {
    id: "af000000-0000-4000-8000-" + String(n).padStart(12, "0"),
    title: "Club project " + n,
    creator_id: "organizer",
    organization_id: "club",
    can_be_managed_by_staff: true,
    visibility: "organization_only",
    status: "upcoming",
    workflow_status: "published",
    event_type: "oneTime",
    pause_signups: false,
    project_timezone: "America/Los_Angeles",
    location: "Center",
    schedule: {
      oneTime: {
        date: "2027-01-02",
        startTime: "07:00",
        endTime: "11:00",
        volunteers: 3,
      },
    },
    created_at: "2026-11-01T12:00:00Z",
    ...overrides,
  };
}
beforeEach(() => {
  calls.length = 0;
  partial = false;
});

test("public, peer and remote-preview loads never request organizer data", async () => {
  const input = [project(1)];
  for (const access of [
    { ...actor, role: null },
    { ...actor, role: "member" },
    { ...actor, viewerId: undefined },
  ]) {
    expect(await withOrganizationOpenings(input, access, now)).toBe(input);
  }
  expect(calls).toHaveLength(0);
});

test("staff receive only published, live, delegated or personally owned counts in their own group", async () => {
  const input = [
    project(1),
    project(2, { can_be_managed_by_staff: false }),
    project(3, { organization_id: "outside" }),
    project(4, { workflow_status: "draft" }),
    project(5, { pause_signups: true }),
    project(6, { status: "cancelled" }),
    project(7, { project_timezone: "UTC" }),
    project(8, { creator_id: "manager", can_be_managed_by_staff: false }),
  ];
  const output = await withOrganizationOpenings(
    input,
    { ...actor, role: "staff" },
    now,
  );
  expect(calls).toEqual([
    {
      p_organization_id: "club",
      p_viewer_id: "manager",
      p_project_ids: [input[0].id, input[7].id],
    },
  ]);
  expect(output[0].openings).toEqual({ state: "available", spots: 1 });
  expect(output[7].openings).toEqual({ state: "full" });
  expect(output.slice(1, 7).some((p) => p.openings)).toBe(false);
  expect(input[0].openings).toBeUndefined();
  expect(JSON.stringify(output)).not.toContain("slots_filled");
});

test("one incomplete aggregate leaves all roster links usable and reports no fictional capacity", async () => {
  partial = true;
  const input = [project(1), project(2)];
  const result = await withOrganizationOpenings(input, actor, now);
  expect(result.map((p) => p.id)).toEqual(input.map((p) => p.id));
  expect(result.map((p) => p.openings)).toEqual([
    { state: "unavailable" },
    { state: "unavailable" },
  ]);
});

test("1001 upcoming projects require just one bounded call per tab, soonest first", async () => {
  const input = Array.from({ length: 1001 }, (_, i) =>
    project(i + 1),
  ).reverse();
  for (const overview of [true, false]) {
    const output = await withOrganizationOpenings(
      input,
      { ...actor, overview },
      now,
    );
    const count = overview ? 4 : 100;
    expect(output.filter((p) => p.openings)).toHaveLength(count);
    expect(calls.at(-1)?.p_project_ids).toEqual(
      input
        .slice(-count)
        .reverse()
        .map((p) => p.id),
    );
  }
  expect(calls).toHaveLength(2);
});
