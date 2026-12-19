import { expect, test } from "bun:test";
import { getProjectTimeline } from "@/utils/project";
import {
  formatShiftRange,
  projectShiftSchedule,
} from "@/lib/projects/project-shifts";
import { generateProjectICalFile } from "@/utils/ical";
import {
  organizerSchedule,
  organizerPhase,
} from "./creator-dashboard-sessions";
import { hasUnmatchedSignup, getSignupStatuses } from "./user-dashboard-status";
import {
  guestSlotTiming,
  type SlotData,
} from "@/app/anonymous/[id]/_components/signup-schedule";
import { buildScheduleReadIndex } from "@/lib/projects/schedule-read-index";
import { getAttendanceScheduleWindow } from "@/lib/attendance/schedule";
import type { Project, Signup } from "@/types";

function shiftsNeedingReview(
  project: Project,
  counts: Record<string, number>,
  now: Date,
) {
  return organizerPhase(
    project,
    organizerSchedule(project, counts),
    now.getTime(),
  ).needsReview;
}

const project = {
  id: "project",
  event_type: "oneTime",
  project_timezone: "America/Los_Angeles",
  schedule: {
    oneTime: {
      date: "2030-07-11",
      startTime: "22:00",
      endTime: "01:00",
      volunteers: 3,
    },
  },
} as Project;
const end = Date.parse("2030-07-12T08:00:00Z");
const attendance = { oneTime: 3 };
test("organizer, guest, volunteer and attendance share one overnight window", () => {
  const window = getAttendanceScheduleWindow(project, "default")!;
  expect(window.endsAt).toBe(end);
  expect(getProjectTimeline(project, new Date(end - 1)).status).toBe(
    "in-progress",
  );
  expect(getProjectTimeline(project, new Date(end)).status).toBe("completed");
  const schedule = projectShiftSchedule(project);
  const interval = schedule.windows.get("oneTime")!;
  expect(interval.end.getTime()).toBe(end);
  expect(
    formatShiftRange(interval.start, interval.end, schedule.timezone),
  ).toContain("PDT");
  expect(
    generateProjectICalFile(
      {
        ...project,
        title: "Food bank",
        description: "Pack food",
        location: "Hall",
      },
      "default",
    ),
  ).toContain("DTEND:20300712T080000Z");
  const slot = {
    check_in_time: "2030-07-12T05:00:00Z",
    endsAt: window.endsAt,
  } as SlotData;
  expect(guestSlotTiming(slot, end - 90 * 60000)).toEqual({
    percent: 50,
    isProjectOver: false,
  });
  expect(guestSlotTiming(slot, end - 5 * 3600000).percent).toBe(0);
  const now = new Date(end + 60000);
  expect(guestSlotTiming(slot, now.getTime())).toEqual({
    percent: 100,
    isProjectOver: true,
  });
  for (const status of ["pending", "approved", "attended"]) {
    const viewer = getSignupStatuses(
      [{ id: "s", schedule_id: "default", status } as Signup],
      project,
      now,
      {},
    );
    expect(viewer[0]?.sessionEndTime.getTime()).toBe(end);
    expect(viewer[0]?.sessionStartTime.getTime()).toBe(window.startsAt);
  }
  expect(shiftsNeedingReview(project, attendance, new Date(end - 1))).toEqual(
    [],
  );
  expect(shiftsNeedingReview(project, attendance, now)).toMatchObject([
    { attendedCount: 3 },
  ]);
  expect(
    shiftsNeedingReview(project, attendance, new Date(end + 48 * 3600000)),
  ).toMatchObject([{ attendedCount: 3 }]);
  expect(
    shiftsNeedingReview(
      { ...project, published: { oneTime: true } },
      attendance,
      now,
    ),
  ).toEqual([]);
});
test("the organizer uses the same publication key as the multi-day award", () => {
  const multi = {
    ...project,
    event_type: "multiDay",
    schedule: {
      multiDay: [
        {
          date: "2030-07-11",
          slots: [{ startTime: "09:00", endTime: "13:00", volunteers: 2 }],
        },
      ],
    },
  } as Project;
  const count = { "2030-07-11-0-0": 1 };
  const now = new Date("2030-07-11T21:00:00Z");
  expect(shiftsNeedingReview(multi, count, now)).toMatchObject([
    { attendedCount: 1 },
  ]);
  expect(
    shiftsNeedingReview(
      { ...multi, published: { "2030-07-11-0": true } },
      count,
      now,
    ),
  ).toEqual([]);
});

test("an ambiguous legacy date warns the volunteer without awarding the wrong session", () => {
  const day = {
    date: "2030-07-11",
    slots: [
      { name: "Cleanup", startTime: "13:00", endTime: "14:00", volunteers: 3 },
    ],
  };
  const repeated: Project = {
    ...project,
    event_type: "multiDay",
    schedule: { multiDay: [day, day] },
  };
  const index = buildScheduleReadIndex(repeated);
  const signups = [
    { id: "s", schedule_id: "2030-07-11-0", status: "approved" } as Signup,
  ];
  expect(hasUnmatchedSignup(signups, index)).toBe(true);
  expect(
    getSignupStatuses(
      signups,
      repeated,
      new Date("2030-07-11T20:00:00Z"),
      {},
      index,
    ),
  ).toEqual([]);
  expect(
    hasUnmatchedSignup(
      [{ ...signups[0], schedule_id: "2030-07-11-0-0" }],
      index,
    ),
  ).toBe(false);
  expect(
    hasUnmatchedSignup([{ ...signups[0], status: "rejected" }], index),
  ).toBe(false);
});

test("management stays available for older attended shifts and respects cancellation and signup-only events", () => {
  const later = new Date(end + 90 * 86_400_000);
  expect(shiftsNeedingReview(project, attendance, later)).toHaveLength(1);
  for (const p of [
    { ...project, status: "cancelled" as const },
    { ...project, verification_method: "signup-only" as const },
  ]) {
    expect(shiftsNeedingReview(p, attendance, later)).toEqual([]);
  }
  expect(shiftsNeedingReview(project, { oneTime: -1 }, later)).toEqual([]);
  expect(shiftsNeedingReview(project, { oneTime: 0 }, later)).toEqual([]);
  expect(shiftsNeedingReview(project, attendance, new Date(end))).toHaveLength(
    1,
  );
});
test("overlapping roles and breaks follow actual sessions, including exact check-in boundaries", () => {
  const projectWithRoles: Project = {
    ...project,
    verification_method: "qr-code",
    event_type: "sameDayMultiArea",
    project_timezone: "Asia/Tokyo",
    schedule: {
      sameDayMultiArea: {
        date: "2030-07-11",
        overallStart: "08:00",
        overallEnd: "20:00",
        roles: [
          {
            name: "Closing",
            startTime: "18:00",
            endTime: "20:00",
            volunteers: 4,
          },
          {
            name: "Set up",
            startTime: "08:00",
            endTime: "11:00",
            volunteers: 5,
          },
          {
            name: "Greeter",
            startTime: "09:00",
            endTime: "10:30",
            volunteers: 1,
          },
        ],
      },
    },
  };
  const schedule = organizerSchedule(projectWithRoles, { "Set up": 4 });
  const at = (instant: string) =>
    organizerPhase(projectWithRoles, schedule, Date.parse(instant));
  expect(schedule.sessions.map((row) => row.name)).toEqual([
    "Set up",
    "Greeter",
    "Closing",
  ]);
  expect(schedule.first.helper).toContain("8:00");
  expect(schedule.last.helper).toContain("8:00");
  expect(at("2030-07-10T20:59:59.999Z")).toMatchObject({
    hasQrPreview: true,
    isCheckInOpen: false,
  });
  expect(at("2030-07-10T21:00:00Z").isCheckInOpen).toBe(true);
  expect(at("2030-07-10T23:00:00Z").isInProgress).toBe(true);
  expect(at("2030-07-11T01:45:00Z").current?.name).toBe("Set up");
  expect(at("2030-07-11T02:00:00Z")).toMatchObject({
    isBetween: true,
    isInProgress: false,
    isCheckInOpen: false,
    next: { name: "Closing" },
    needsReview: [{ name: "Set up" }],
  });
  expect(at("2030-07-11T07:00:00Z")).toMatchObject({
    isCheckInOpen: true,
    isInProgress: false,
  });
  expect(at("2030-07-11T11:00:00Z")).toMatchObject({
    isCompleted: true,
    isCheckInOpen: false,
    isInProgress: false,
  });
});
