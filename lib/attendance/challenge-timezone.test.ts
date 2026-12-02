import { describe, expect, test } from "bun:test";

import {
  getAttendanceScheduleWindow,
  listAttendanceScheduleIds,
} from "./challenge";
import {
  getAttendanceSession,
  getQrAvailability,
  listAttendanceSessions,
} from "./schedule";
import { getSessionProgress } from "@/app/attend/[projectId]/_components/attendance-session";
import type { Project } from "@/types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function oneTimeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    title: "Test Project",
    description: "",
    location: "",
    event_type: "oneTime",
    verification_method: "qr-code",
    require_login: false,
    creator_id: "00000000-0000-0000-0000-000000000002",
    schedule: {
      oneTime: {
        date: "2026-09-15",
        startTime: "09:00",
        endTime: "12:00",
        volunteers: 10,
      },
    },
    status: "upcoming",
    visibility: "unlisted",
    pause_signups: false,
    profiles: {} as Project["profiles"],
    created_at: "2026-01-01T00:00:00Z",
    project_timezone: "America/Los_Angeles",
    ...overrides,
  } as Project;
}

// ---------------------------------------------------------------------------
// getAttendanceScheduleWindow — invalid timezone
// ---------------------------------------------------------------------------

describe("getAttendanceScheduleWindow — timezone handling", () => {
  test("returns null for an invalid IANA timezone (never throws)", () => {
    const project = oneTimeProject({ project_timezone: "Invalid/Zone" });
    // Must not throw; must return null so attendance window never silently opens.
    const result = getAttendanceScheduleWindow(project, "oneTime");
    expect(result).toBeNull();
  });

  test("returns null for a clearly bogus timezone string", () => {
    const project = oneTimeProject({ project_timezone: "NOTREAL" });
    const result = getAttendanceScheduleWindow(project, "oneTime");
    expect(result).toBeNull();
  });

  test("returns a valid window for UTC", () => {
    const project = oneTimeProject({ project_timezone: "UTC" });
    const window = getAttendanceScheduleWindow(project, "oneTime");
    expect(window).not.toBeNull();
    if (window) {
      // 2026-09-15 09:00 UTC → 1758045600000 (exact epoch ms)
      expect(window.startsAt).toBe(Date.UTC(2026, 8, 15, 9, 0, 0));
      expect(window.endsAt).toBe(Date.UTC(2026, 8, 15, 12, 0, 0));
      expect(window.endsAt).toBeGreaterThan(window.startsAt);
    }
  });

  test("returns a valid window for America/New_York (DST-observing zone)", () => {
    // 2026-09-15 is in US EDT (UTC-4).
    // 09:00 EDT = 13:00 UTC
    const project = oneTimeProject({ project_timezone: "America/New_York" });
    const window = getAttendanceScheduleWindow(project, "oneTime");
    expect(window).not.toBeNull();
    if (window) {
      expect(window.startsAt).toBe(Date.UTC(2026, 8, 15, 13, 0, 0));
      expect(window.endsAt).toBe(Date.UTC(2026, 8, 15, 16, 0, 0));
      expect(window.endsAt).toBeGreaterThan(window.startsAt);
    }
  });

  test("returns a valid window for America/Los_Angeles (PST/PDT)", () => {
    // 2026-09-15 is in US PDT (UTC-7).
    // 09:00 PDT = 16:00 UTC
    const project = oneTimeProject({ project_timezone: "America/Los_Angeles" });
    const window = getAttendanceScheduleWindow(project, "oneTime");
    expect(window).not.toBeNull();
    if (window) {
      expect(window.startsAt).toBe(Date.UTC(2026, 8, 15, 16, 0, 0));
      expect(window.endsAt).toBe(Date.UTC(2026, 8, 15, 19, 0, 0));
    }
  });

  test("rejects calendar-normalized dates instead of rolling into March", () => {
    const project = oneTimeProject({
      project_timezone: "UTC",
      schedule: {
        oneTime: {
          date: "2026-02-30",
          startTime: "09:00",
          endTime: "12:00",
          volunteers: 10,
        },
      },
    });

    expect(getAttendanceScheduleWindow(project, "oneTime")).toBeNull();
  });

  test("rejects out-of-range and non-canonical clock times", () => {
    for (const invalidTime of ["99:99", "24:00", "9:00", "09:00:00"]) {
      const project = oneTimeProject({
        project_timezone: "UTC",
        schedule: {
          oneTime: {
            date: "2026-09-15",
            startTime: invalidTime,
            endTime: "12:00",
            volunteers: 10,
          },
        },
      });

      expect(getAttendanceScheduleWindow(project, "oneTime")).toBeNull();
    }
  });

  test("invalid timezone makes scheduleIds still list correctly", () => {
    // listAttendanceScheduleIds is pure and does not use timezone.
    const project = oneTimeProject({ project_timezone: "Bogus/Zone" });
    const ids = listAttendanceScheduleIds(project);
    expect(ids).toEqual(["oneTime"]);
  });

  test("window for valid zone has endsAt > startsAt (not NaN)", () => {
    const project = oneTimeProject({ project_timezone: "Europe/London" });
    const window = getAttendanceScheduleWindow(project, "oneTime");
    expect(window).not.toBeNull();
    if (window) {
      expect(Number.isNaN(window.startsAt)).toBe(false);
      expect(Number.isNaN(window.endsAt)).toBe(false);
      expect(window.endsAt).toBeGreaterThan(window.startsAt);
    }
  });

  test("overnight slot rolls forward correctly for valid timezone", () => {
    const project = oneTimeProject({
      project_timezone: "UTC",
      schedule: {
        oneTime: {
          date: "2026-09-15",
          startTime: "22:00",
          endTime: "02:00",
          volunteers: 5,
        },
      },
    });
    const window = getAttendanceScheduleWindow(project, "oneTime");
    expect(window).not.toBeNull();
    if (window) {
      const startUtc = Date.UTC(2026, 8, 15, 22, 0, 0);
      const endUtc = Date.UTC(2026, 8, 16, 2, 0, 0);
      expect(window.startsAt).toBe(startUtc);
      expect(window.endsAt).toBe(endUtc);
    }
  });
});

describe("legacy attendance session windows", () => {
  test("one-time aliases resolve to the same actual window", () => {
    const project = oneTimeProject();
    const expected = getAttendanceScheduleWindow(project, "oneTime");
    for (const id of ["0", "default"])
      expect(getAttendanceScheduleWindow(project, id)).toEqual(expected);
    expect(getAttendanceScheduleWindow(project, "unknown")).toBeNull();
  });
  test("all multi-day aliases preserve the selected session window", () => {
    const project = oneTimeProject({
      event_type: "multiDay",
      schedule: {
        multiDay: [
          {
            date: "2026-09-15",
            slots: [
              { startTime: "09:00", endTime: "12:00", volunteers: 5 },
              { startTime: "13:00", endTime: "15:00", volunteers: 5 },
            ],
          },
        ],
      },
    });
    const expected = getAttendanceScheduleWindow(project, "2026-09-15-0-1");
    expect(expected).not.toBeNull();
    for (const id of ["2026-09-15-1", "0-1", "day-0-slot-1"])
      expect(getAttendanceScheduleWindow(project, id)).toEqual(expected);
    expect(getAttendanceScheduleWindow(project, "day-0-slot-2")).toBeNull();
    expect(getAttendanceScheduleWindow(project, "2026-09-15-7-1")).toBeNull();
  });
  test("role aliases resolve without crossing into another role", () => {
    const project = oneTimeProject({
      event_type: "sameDayMultiArea",
      schedule: {
        sameDayMultiArea: {
          date: "2026-09-15",
          overallStart: "09:00",
          overallEnd: "15:00",
          roles: [
            {
              name: "Setup",
              startTime: "09:00",
              endTime: "12:00",
              volunteers: 5,
            },
            {
              name: "Cleanup",
              startTime: "13:00",
              endTime: "15:00",
              volunteers: 5,
            },
          ],
        },
      },
    });
    const expected = getAttendanceScheduleWindow(project, "Cleanup");
    expect(expected).not.toBeNull();
    expect(getAttendanceScheduleWindow(project, "role-1")).toEqual(expected);
    expect(getAttendanceScheduleWindow(project, "role-2")).toBeNull();
  });

  test("literal role names win collisions while unclaimed positional aliases still resolve", () => {
    const project = oneTimeProject({
      event_type: "sameDayMultiArea",
      schedule: {
        sameDayMultiArea: {
          date: "2026-09-15",
          overallStart: "09:00",
          overallEnd: "15:00",
          roles: [
            {
              name: "Setup",
              startTime: "13:00",
              endTime: "15:00",
              volunteers: 5,
            },
            {
              name: "role-0",
              startTime: "09:00",
              endTime: "11:00",
              volunteers: 5,
            },
          ],
        },
      },
    });
    const named = getAttendanceScheduleWindow(project, "role-0");
    expect(named).toEqual({
      scheduleId: "role-0",
      startsAt: Date.parse("2026-09-15T16:00:00Z"),
      endsAt: Date.parse("2026-09-15T18:00:00Z"),
    });
    expect(getAttendanceScheduleWindow(project, "role-1")).toEqual(named);
    expect(getAttendanceScheduleWindow(project, "Setup")?.startsAt).toBe(
      Date.parse("2026-09-15T20:00:00Z"),
    );
  });
});

describe("QR availability for an overnight role in the project timezone", () => {
  const project = oneTimeProject({
    event_type: "sameDayMultiArea",
    project_timezone: "Pacific/Honolulu",
    schedule: {
      sameDayMultiArea: {
        date: "2026-12-01",
        overallStart: "08:00",
        overallEnd: "23:30",
        roles: [
          {
            name: "Setup",
            startTime: "08:00",
            endTime: "10:00",
            volunteers: 2,
          },
          {
            name: "Night",
            startTime: "23:00",
            endTime: "01:30",
            volunteers: 2,
          },
        ],
      },
    },
  });
  const startsAt = Date.parse("2026-12-02T09:00:00Z");
  const endsAt = Date.parse("2026-12-02T11:30:00Z");

  test("positional role aliases supply the same details and instants to the volunteer and organizer", () => {
    const night = listAttendanceSessions(project).find(
      (session) => session.name === "Night",
    );
    expect(night).toEqual({
      name: "Night",
      scheduleId: "Night",
      date: "2026-12-01",
      startTime: "23:00",
      endTime: "01:30",
      startsAt,
      endsAt,
    });
    expect(getAttendanceSession(project, "role-1")).toEqual(night ?? null);
  });

  test("opens preview at seven days and scanning at two hours, closing at the exact end", () => {
    const session = getAttendanceSession(project, "Night")!;
    const preview = startsAt - 7 * 86400000;
    const scan = startsAt - 2 * 3600000;
    for (const [time, expected] of [
      [preview - 1, "upcoming"],
      [preview, "preview"],
      [scan - 1, "preview"],
      [scan, "scannable"],
      [endsAt - 1, "scannable"],
      [endsAt, "ended"],
    ] as const)
      expect(getQrAvailability(session, time)).toBe(expected);
  });

  test("keeps progress active through the last millisecond and caps elapsed time at the overnight end", () => {
    const { endsAt: end } = getAttendanceSession(project, "role-1")!;
    const checkIn = end - 90500;
    expect(
      getSessionProgress(checkIn, end, checkIn - 1).progressPercentage,
    ).toBe(0);
    expect(
      getSessionProgress(checkIn, end, checkIn + 45250).progressPercentage,
    ).toBe(50);
    const last = getSessionProgress(checkIn, end, end - 1);
    expect(last.ended).toBe(false);
    expect(last.progressPercentage).toBeLessThan(100);
    expect(last.remainingTimeFormatted).toBe("1m");
    for (const now of [end, end + 86400000]) {
      expect(getSessionProgress(checkIn, end, now)).toEqual({
        ended: true,
        elapsedMs: 90500,
        progressPercentage: 100,
        remainingTimeFormatted: "Session ended",
      });
    }
    expect(getSessionProgress(end, end, end).progressPercentage).toBe(100);
  });
});
