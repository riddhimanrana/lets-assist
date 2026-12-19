import { expect, test } from "bun:test";
import type { Project, Signup } from "@/types";
import {
  cancellationForShift,
  getScheduleSlotSummary,
  startsWithinOneDay,
} from "./project-schedule-summary";

const slot = { startTime: "09:00", endTime: "11:00", volunteers: 2 };
const project = {
  event_type: "multiDay",
  project_timezone: "America/Los_Angeles",
  schedule: {
    multiDay: [
      { date: "2026-01-24", slots: [{ ...slot, name: "Food pantry" }] },
      { date: "2026-07-24", slots: [{ ...slot, name: "Pack boxes" }] },
    ],
  },
} as Project;
const active = {
  id: "applied",
  status: "approved",
  schedule_id: "1-0",
  check_in_time: null,
} as Signup;
test("cancellation uses the only active signup for this exact shift, including legacy saved ids", () => {
  const target = "2026-07-24-1-0";
  expect(
    cancellationForShift(project, target, [
      { ...active, status: "cancelled", id: "old" },
      active,
    ]),
  ).toBe("applied");
  expect(
    cancellationForShift(project, target, [
      active,
      { ...active, id: "duplicate" },
    ]),
  ).toBeNull();
  expect(
    cancellationForShift(project, target, [{ ...active, status: "pending" }]),
  ).toBe("applied");
  for (const status of ["attended", "cancelled", "rejected"] as const) {
    expect(
      cancellationForShift(project, target, [{ ...active, status }]),
    ).toBeNull();
  }
  expect(
    cancellationForShift(project, target, [
      { ...active, check_in_time: "2026-07-24T16:00:00Z" },
    ]),
  ).toBeNull();
  expect(cancellationForShift(project, "0-0", [active])).toBeNull();
  expect(cancellationForShift(project, "unknown", [active])).toBeNull();
});
test("confirmation and the late warning use the project time, never a UTC day or viewer time", () => {
  const result = getScheduleSlotSummary(project, "1-0");
  expect(result.project_timezone).toBe("America/Los_Angeles");
  expect(result.slot?.shiftName).toBe("Pack boxes");
  const start = result.slot!.start;
  expect(start.getTime()).toBe(Date.parse("2026-07-24T16:00:00Z"));
  expect(startsWithinOneDay(start, Date.parse("2026-07-23T16:00:00Z"))).toBe(
    false,
  );
  expect(startsWithinOneDay(start, Date.parse("2026-07-23T16:00:01Z"))).toBe(
    true,
  );
  expect(startsWithinOneDay(start, start.getTime())).toBe(false);
  expect(startsWithinOneDay(undefined)).toBe(false);
  expect(getScheduleSlotSummary(project, "unknown").date).toBe("");
  expect(
    getScheduleSlotSummary(project, "2026-01-24-0").slot?.start.getTime(),
  ).toBe(Date.parse("2026-01-24T17:00:00Z"));
});
