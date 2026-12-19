import { describe, expect, test } from "bun:test";
import { format } from "date-fns";
import { pinsWithinRadius, projectPins } from "../map/project-locations";
import {
  formatDateDisplay,
  getRemainingSpots,
} from "../project-view/project-display";
import {
  filterAndSortProjects,
  projectDateShortcut,
} from "./project-feed-filtering";
import type { ProjectWithSignups } from "./types";

const slot = { startTime: "09:00", endTime: "11:00", volunteers: 8 };
const saturday = "2026-03-07";
const sunday = "2026-03-08";
const now = new Date("2026-03-06T23:00:00Z");
const example: ProjectWithSignups = {
  id: "park",
  title: "Park cleanup",
  description: "Pick up litter",
  location: "Community park",
  event_type: "oneTime",
  verification_method: "manual",
  require_login: false,
  creator_id: "organizer",
  schedule: { oneTime: { ...slot, date: saturday } },
  status: "upcoming",
  visibility: "public",
  pause_signups: false,
  created_at: "2026-01-01T00:00:00.000Z",
  workflow_status: "published",
  project_timezone: "America/Los_Angeles",
  slots_filled: 0,
};
const weekend: ProjectWithSignups = {
  ...example,
  event_type: "multiDay",
  schedule: {
    multiDay: [
      { date: saturday, slots: [slot] },
      { date: sunday, slots: [slot] },
    ],
  },
};

function filter(project: ProjectWithSignups, day?: number) {
  return filterAndSortProjects({
    projects: [project],
    now,
    dateFilter: day ? { from: new Date(2026, 2, day) } : undefined,
  });
}

describe("projects available to join", () => {
  test("the next available day and its spots agree across project views", () => {
    for (const alias of [
      "0-0",
      saturday + "-0",
      saturday + "-0-0",
      "day-0-slot-0",
    ]) {
      const project = {
        ...weekend,
        slots_filled: 10,
        slots_filled_by_schedule: { [alias]: 8, "1-0": 2 },
      };
      expect(filter(project, 7)).toEqual([]);
      const [match] = filter(project, 8);
      expect(match.discovery.start.getTime()).toBe(
        Date.parse("2026-03-08T16:00:00.000Z"),
      );
      expect(match.discovery.end.getTime()).toBe(
        Date.parse("2026-03-08T18:00:00.000Z"),
      );
      expect(getRemainingSpots(match)).toBe(6);
      expect(formatDateDisplay(match)).toContain("Mar 8");
      expect(formatDateDisplay(match)).toContain("9:00 AM");
      expect(filter(project)).toEqual([match]);
    }
  });
  test("the local calendar date can differ from the date in UTC", () => {
    const project = {
      ...example,
      project_timezone: "Asia/Tokyo",
      schedule: {
        oneTime: {
          ...slot,
          date: saturday,
          startTime: "07:00",
          endTime: "09:30",
        },
      },
    };
    expect(filter(project, 6)).toEqual([]);
    expect(filter(project, 7)[0].discovery.start.getTime()).toBe(
      Date.parse("2026-03-06T22:00:00.000Z"),
    );
    expect(formatDateDisplay(filter(project)[0])).toContain("Mar 7");
  });
  test("mixed role ids, ended sessions and abandoned signups cannot inflate availability", () => {
    const project: ProjectWithSignups = {
      ...example,
      event_type: "sameDayMultiArea",
      schedule: {
        sameDayMultiArea: {
          date: saturday,
          overallStart: "09:00",
          overallEnd: "17:00",
          roles: [
            { ...slot, name: "Greet" },
            { ...slot, name: "Stock", startTime: "12:00", endTime: "14:00" },
            { ...slot, name: "Clean up", startTime: "15:00", endTime: "17:00" },
          ],
        },
      },
      slots_filled: 11,
      slots_filled_by_schedule: { "role-1": 5, Stock: 3, "Clean up": 3 },
    };
    const [active] = filterAndSortProjects({
      projects: [project],
      now: new Date("2026-03-07T19:00:00Z"),
    });
    expect(active.discovery.spots).toBe(5);
    expect(active.discovery.start.getTime()).toBe(
      Date.parse("2026-03-07T23:00:00.000Z"),
    );
    expect(
      filterAndSortProjects({
        projects: [project],
        now: new Date("2026-03-08T01:00:00Z"),
      }),
    ).toEqual([]);
  });
  test("the total is a hard cap even for missing legacy ids", () => {
    expect(filter({ ...weekend, slots_filled: 15 })[0].discovery.spots).toBe(1);
    expect(filter({ ...weekend, slots_filled: 16 })).toEqual([]);
    expect(formatDateDisplay(filter(weekend)[0])).toContain("+1 more day");
  });
  test("sort uses remaining spots and next open date and preserves the source order", () => {
    const large = {
      ...example,
      id: "large",
      schedule: { oneTime: { ...slot, date: sunday, volunteers: 100 } },
      slots_filled: 99,
    };
    const projects = [large, example];
    expect(
      filterAndSortProjects({ projects, now, volunteersSort: "desc" }).map(
        (p) => p.id,
      ),
    ).toEqual(["park", "large"]);
    expect(
      filterAndSortProjects({ projects, now, dateSort: "asc" })[0].id,
    ).toBe("park");
    expect(
      filterAndSortProjects({ projects, now, dateSort: "desc" })[0].id,
    ).toBe("large");
    expect(projects[0]).toBe(large);
  });
  test("malformed or unavailable projects are skipped without dropping valid results", () => {
    const projects: ProjectWithSignups[] = [
      { ...example, pause_signups: true },
      { ...example, status: "cancelled" },
      { ...example, status: "completed" },
      { ...example, workflow_status: "draft" },
      { ...example, schedule: { oneTime: { ...slot, date: "broken" } } },
      {
        ...example,
        schedule: { oneTime: { ...slot, startTime: "25:30", date: saturday } },
      },
      { ...weekend, schedule: { multiDay: [{ date: sunday, slots: null! }] } },
      { ...example, event_type: "sameDayMultiArea", schedule: {} },
      example,
    ];
    expect(filterAndSortProjects({ projects, now })).toHaveLength(1);
  });
  test("an overnight shift stays open after local midnight until the attendance cutoff", () => {
    const projects = [
      {
        ...example,
        schedule: {
          oneTime: {
            ...slot,
            date: saturday,
            startTime: "22:00",
            endTime: "01:00",
          },
        },
      },
    ];
    const end = new Date("2026-03-08T09:00:00Z");
    const during = filterAndSortProjects({
      projects,
      now: new Date(end.getTime() - 1),
    });
    expect(during[0]?.discovery.end.getTime()).toBe(end.getTime());
    expect(filterAndSortProjects({ projects, now: end })).toEqual([]);
  });
  test("shortcuts use inclusive calendar dates even over a year boundary or clock change", () => {
    const dates = (
      label: Parameters<typeof projectDateShortcut>[0],
      date: Date,
    ) =>
      Object.values(projectDateShortcut(label, date)).map((day) =>
        format(day, "yyyy-MM-dd"),
      );
    expect(dates("This weekend", new Date(2026, 2, 2))).toEqual([
      saturday,
      sunday,
    ]);
    expect(dates("This weekend", new Date(2026, 2, 7, 23))).toEqual([
      saturday,
      sunday,
    ]);
    expect(dates("This weekend", new Date(2026, 2, 8))).toEqual([
      sunday,
      sunday,
    ]);
    expect(dates("Today", new Date(2026, 2, 7))).toEqual([saturday, saturday]);
    expect(dates("Next 7 days", new Date(2026, 11, 29))).toEqual([
      "2026-12-29",
      "2027-01-04",
    ]);
    expect(dates("Next 7 days", new Date(2026, 2, 7))).toEqual([
      saturday,
      "2026-03-13",
    ]);
  });
});

test("map pins accept zero, reject malformed coordinates, and filter across the date line", () => {
  const at = (latitude: number, longitude: number) => ({
    ...example,
    location_data: { text: "Park", coordinates: { latitude, longitude } },
  });
  const pins = projectPins(
    filterAndSortProjects({
      now,
      projects: [
        example,
        at(0, 0),
        at(0, -179.99),
        at(92, 0),
        at(1, Infinity),
        at(NaN, 0),
      ],
    }),
  );
  expect(pins).toHaveLength(2);
  expect(pinsWithinRadius(pins, null, 1)).toBe(pins);
  expect(pinsWithinRadius(pins, { lat: 0, lng: 179.99 }, 1)).toEqual([]);
  expect(pinsWithinRadius(pins, { lat: 0, lng: 179.99 }, 2)).toEqual([pins[1]]);
  expect(pinsWithinRadius(pins, { lat: 0, lng: 0 }, 0)).toEqual([pins[0]]);
});
