import { expect, test } from "bun:test";
import { getActiveUnpublishedSessions } from "./creator-dashboard-sessions";
import { hasUnmatchedSignup, getSignupStatuses } from "./user-dashboard-status";
import {
  guestSlotTiming,
  type SlotData,
} from "@/app/anonymous/[id]/_components/signup-schedule";
import { buildScheduleReadIndex } from "@/lib/projects/schedule-read-index";
import { getAttendanceScheduleWindow } from "@/lib/attendance/schedule";
import type { Project, Signup } from "@/types";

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
  const slot = {
    check_in_time: "2030-07-12T05:00:00Z",
    endsAt: window.endsAt,
  } as SlotData;
  expect(guestSlotTiming(slot, end - 90 * 60000)).toEqual({
    percent: 50,
    isProjectOver: false,
    hoursLeft: 0,
  });
  expect(guestSlotTiming(slot, end - 5 * 3600000).percent).toBe(0);
  const now = new Date(end + 60000);
  expect(guestSlotTiming(slot, now.getTime())).toEqual({
    percent: 100,
    isProjectOver: true,
    hoursLeft: 48,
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
  expect(
    getActiveUnpublishedSessions(project, attendance, new Date(end - 1)),
  ).toEqual([]);
  expect(getActiveUnpublishedSessions(project, attendance, now)).toMatchObject([
    { attendedCount: 3, hoursRemaining: 48 },
  ]);
  expect(
    getActiveUnpublishedSessions(
      project,
      attendance,
      new Date(end + 48 * 3600000),
    ),
  ).toEqual([]);
  expect(
    getActiveUnpublishedSessions(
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
  expect(getActiveUnpublishedSessions(multi, count, now)).toMatchObject([
    { attendedCount: 1, hoursRemaining: 47 },
  ]);
  expect(
    getActiveUnpublishedSessions(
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
