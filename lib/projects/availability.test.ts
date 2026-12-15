import { describe, expect, it } from "bun:test";

import {
  ACTIVE_PROJECT_SIGNUP_STATUSES,
  formatSpotsLeft,
  getProjectRemainingSpots,
} from "@/lib/projects/availability";
import type { Project } from "@/types";
import { readProjectCapacity } from "./project-capacity";
import { buildScheduleReadIndex } from "./schedule-read-index";
type Client = Parameters<typeof readProjectCapacity>[1];

const PROJECT_ID = "22222222-2222-4222-8222-222222222222";

const project = {
  id: PROJECT_ID,
  event_type: "oneTime",
  schedule: {
    oneTime: {
      date: "2030-03-14",
      startTime: "09:00",
      endTime: "12:00",
      volunteers: 25,
    },
  },
} as unknown as Project;

const signups = [
  "pending",
  "approved",
  "attended",
  "rejected",
  "cancelled",
].map((status) => ({ project_id: PROJECT_ID, schedule_id: "oneTime", status }));

type Filter = { column: string; values: readonly string[] };

/**
 * Stands in for PostgREST: applies the `.eq` and `.in` filters the caller
 * asks for, so a status list that drops `pending` shows up in the result.
 */
function createSignupClient(rows: typeof signups) {
  const requested: Filter[] = [];
  const items = rows.map((row, i) => ({
    ...row,
    id: String(i + 1).padStart(6, "0"),
  }));
  let pages = 0;
  const client = {
    from(table: string) {
      expect(table).toBe("project_signups");
      let filtered = items;
      let take = 0;
      return {
        select(columns: string) {
          expect(columns).toBe("id,schedule_id,status");
          return this;
        },
        eq(column: string, value: string) {
          filtered = filtered.filter(
            (row) => row[column as keyof typeof row] === value,
          );
          return this;
        },
        in(column: string, values: string[]) {
          requested.push({ column, values });
          filtered = filtered.filter((row) =>
            values.includes(row[column as keyof typeof row]),
          );
          return this;
        },
        order(column: string) {
          expect(column).toBe("id");
          return this;
        },
        gt(column: string, value: string) {
          expect(column).toBe("id");
          filtered = filtered.filter((row) => row.id > value);
          return this;
        },
        limit(n: number) {
          take = n;
          return this;
        },
        then(done: (response: unknown) => unknown) {
          pages++;
          return Promise.resolve(
            done({
              data: filtered.slice(0, take),
              count: pages === 1 ? filtered.length : null,
              error: null,
            }),
          );
        },
      };
    },
  } as unknown as Client;
  return { client, requested, pages: () => pages };
}

describe("remaining capacity", () => {
  it("counts legacy multi-day IDs alongside current IDs without assigning removed slots", async () => {
    const multiDay = {
      ...project,
      event_type: "multiDay",
      schedule: {
        multiDay: [{ date: "2030-03-14", slots: [{ volunteers: 8 }] }],
      },
    } as unknown as Project;
    const rows = [
      {
        project_id: PROJECT_ID,
        schedule_id: "2030-03-14-0",
        status: "approved",
      },
      {
        project_id: PROJECT_ID,
        schedule_id: "2030-03-14-0-0",
        status: "attended",
      },
      { project_id: PROJECT_ID, schedule_id: "0-0", status: "pending" },
      {
        project_id: PROJECT_ID,
        schedule_id: "2030-03-14-0-1",
        status: "approved",
      },
      {
        project_id: PROJECT_ID,
        schedule_id: "2030-03-14-0",
        status: "cancelled",
      },
      {
        project_id: "another-project",
        schedule_id: "2030-03-14-0",
        status: "approved",
      },
    ];
    const { client } = createSignupClient(rows);
    expect(
      (await readProjectCapacity(multiDay, client, false)).remaining,
    ).toEqual({
      "2030-03-14-0-0": 5,
    });
  });

  it("counts pending, approved and attended sign-ups as taken, and nothing else", () => {
    expect([...ACTIVE_PROJECT_SIGNUP_STATUSES]).toEqual([
      "pending",
      "approved",
      "attended",
    ]);
  });

  it("gives the project card and the project page the same number", async () => {
    const { client, requested } = createSignupClient(signups);

    const cardRemaining = getProjectRemainingSpots({ ...project, signups });
    const pageRemaining = (await readProjectCapacity(project, client, false))
      .remaining;

    expect(cardRemaining).toBe(22);
    expect(pageRemaining).toEqual({ oneTime: 22 });
    expect(pageRemaining.oneTime).toBe(cardRemaining);
    expect(requested.find(({ column }) => column === "status")?.values).toEqual(
      [...ACTIVE_PROJECT_SIGNUP_STATUSES],
    );
  });

  it("rolls up attendance beyond the REST row ceiling without serializing other signups", async () => {
    const rows = Array.from({ length: 1205 }, (_, i) => signups[i % 3]);
    const { client, pages } = createSignupClient(rows);
    const result = await readProjectCapacity(
      { ...project, visibility: "public" },
      client,
      true,
    );
    expect(pages()).toBe(3);
    expect(result).toEqual({
      remaining: { oneTime: 0 },
      attended: { oneTime: 401 },
    });
  });

  it("public capacity uses only the aggregate and an incomplete receipt fails closed", async () => {
    const visible = { ...project, visibility: "public" as const };
    const db = (rows: unknown) =>
      ({
        rpc: async (name: string, args: unknown) => {
          expect(name).toBe("project_occupancy_for_visible_projects");
          expect(args).toEqual({
            p_project_ids: [PROJECT_ID],
            p_viewer_id: null,
            p_organization_id: null,
          });
          return { data: rows, error: null };
        },
      }) as unknown as Client;
    expect(
      await readProjectCapacity(
        visible,
        db([
          {
            project_id: PROJECT_ID,
            slots_filled: 14,
            slots_filled_by_schedule: { default: 11, oneTime: 2, removed: 1 },
          },
        ]),
        false,
      ),
    ).toEqual({
      remaining: { oneTime: 12 },
      attended: {},
    });
    await expect(readProjectCapacity(visible, db([]), false)).rejects.toThrow(
      "unavailable",
    );
  });

  it("ambiguous date aliases and positional role names do not double-count places", () => {
    const days = Array.from({ length: 2 }, () => ({
      date: "2030-03-14",
      slots: [{ volunteers: 8 }],
    }));
    const idx = buildScheduleReadIndex({
      event_type: "multiDay",
      schedule: { multiDay: days },
    } as Project);
    expect(idx.get("2030-03-14-0")).toBeNull();
    expect(idx.get("day-0-slot-0")).toBe("2030-03-14-0-0");
    const names = buildScheduleReadIndex({
      event_type: "sameDayMultiArea",
      schedule: {
        sameDayMultiArea: { roles: [{ name: "first" }, { name: "role-0" }] },
      },
    } as Project);
    expect(names.get("role-0")).toBe("role-0");
    expect(names.get("role-1")).toBe("role-0");
  });
});

describe("formatSpotsLeft", () => {
  it("uses one wording for every surface", () => {
    expect(formatSpotsLeft(23, 25)).toBe("23 of 25 spots left");
    expect(formatSpotsLeft(1, 25)).toBe("1 of 25 spots left");
    expect(formatSpotsLeft(1, 1)).toBe("1 of 1 spot left");
    expect(formatSpotsLeft(22)).toBe("22 spots left");
    expect(formatSpotsLeft(1)).toBe("1 spot left");
    expect(formatSpotsLeft(0, 25)).toBe("Full");
    expect(formatSpotsLeft(0)).toBe("Full");
  });
});
