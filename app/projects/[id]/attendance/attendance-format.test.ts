import { expect, test } from "bun:test";
import {
  attendanceClock,
  attendanceEntries,
  filterAttendance,
  initialFilters,
  nextAttendanceStep,
  type Attendance,
  type AttendanceRoster,
} from "./attendance-format";

const start = Date.parse("2026-10-24T23:30:00Z");
const end = Date.parse("2026-10-25T03:30:00Z");
const shift = {
  id: "__proto__",
  label: "Greeters",
  startsAt: start,
  endsAt: end,
  range: "Night shift",
};
const base: Attendance = {
  id: "signup",
  name: "Ari Example",
  email: "volunteer@example.org",
  phone: "555-0101",
  guest: true,
  confirmed: true,
  pending: false,
  reviewed: false,
  checkIn: null,
  checkOut: null,
  shift: shift.id,
};
const roster: AttendanceRoster = {
  id: "project",
  title: "Fictional night shift",
  method: "manual",
  closed: false,
  timeZone: "Europe/London",
  loadedAt: start,
  opensAt: start - 7200000,
  shifts: [
    shift,
    {
      ...shift,
      id: "all",
      label: "Cleanup",
      startsAt: end,
      endsAt: end + 3600000,
    },
  ],
  rows: [base],
};

function step(
  row: Partial<Attendance> = {},
  now = start,
  options: Partial<AttendanceRoster> = {},
) {
  const list = { ...roster, ...options, rows: [{ ...base, ...row }] };
  return nextAttendanceStep(list, attendanceEntries(list)[0], now);
}
test("each shift opens independently and closes at the exact end", () => {
  expect(step({}, start - 7200001)).toEqual({
    note: "Opens 2 hours before shift",
  });
  expect(step({}, start - 7200000)).toEqual({ action: "in" });
  expect(step({}, end - 1)).toEqual({ action: "in" });
  expect(step({}, end)).toEqual({ note: "Shift ended" });
  expect(step({ shift: "all" })).toEqual({
    note: "Opens 2 hours before shift",
  });
  expect(step({ shift: "all" }, end)).toEqual({ action: "in" });
});
test("guest confirmation, approval, project state and review gate the only displayed action", () => {
  for (const override of [
    { confirmed: false },
    { shift: null },
    { pending: true },
    { checkIn: "invalid" },
    { reviewed: true },
    { checkOut: "2026-10-24T23:30:00Z" },
  ])
    expect(step(override)).not.toHaveProperty("action");
  expect(step({}, start, { closed: true })).not.toHaveProperty("action");
  expect(step({}, start, { method: "auto" })).not.toHaveProperty("action");
  expect(step({}, start, { method: "signup-only" })).not.toHaveProperty(
    "action",
  );
  expect(step({}, start, { method: "qr-code" })).toEqual({ action: "in" });
});
test("late checkout remains available, without offering to change an existing or reviewed checkout", () => {
  const row = { checkIn: new Date(start).toISOString() };
  expect(step(row, end + 5000)).toEqual({ action: "out" });
  expect(step({ ...row, reviewed: true }, end)).toEqual({
    note: "Review in Hours",
  });
  expect(
    step({ ...row, checkOut: new Date(end).toISOString() }, end + 5000),
  ).toEqual({ note: "Complete" });
  expect(
    step({ ...row, checkOut: new Date(start).toISOString() }, end),
  ).toEqual({ note: "Review in Hours" });
  expect(step({ checkIn: new Date(end).toISOString() }, end + 5000)).toEqual({
    note: "Review in Hours",
  });
});
test("clocks distinguish the two 1 AMs across the project’s daylight saving change", () => {
  const clock = attendanceClock(roster.timeZone);
  expect(clock("2026-10-25T00:30Z")).toContain("1:30 AM GMT+1");
  expect(clock("2026-10-25T01:30Z")).toMatch(/1:30 AM GMT(?:\+0)?$/u);
  expect(clock("bad-date")).toBe("Invalid time");
});
test("filter and sort all matches before taking a visible page, including shifts named all or __proto__", () => {
  const entries = attendanceEntries({
    ...roster,
    rows: [
      base,
      {
        ...base,
        id: "old",
        name: "Ali",
        checkIn: new Date(start).toISOString(),
      },
      {
        ...base,
        id: "new",
        name: "Zed",
        shift: "all",
        checkIn: new Date(start + 2000).toISOString(),
      },
      { ...base, id: "unknown", name: "Guest", shift: null },
    ],
  });
  function ids(patch: Partial<typeof initialFilters>) {
    return filterAttendance(entries, { ...initialFilters, ...patch }).map(
      (item) => item.row.id,
    );
  }
  expect(ids({ shift: "s:__proto__" })).toEqual(["old", "signup"]);
  expect(ids({ shift: "s:all" })).toEqual(["new"]);
  expect(ids({ shift: "unknown" })).toEqual(["unknown"]);
  expect(ids({ query: "  ARI  ", status: "waiting" })).toEqual(["signup"]);
  expect(ids({ query: "555", status: "present", sort: "recent" })).toEqual([
    "new",
    "old",
  ]);
  expect(ids({ query: "@EXAMPLE", sort: "earliest" })).toEqual([
    "old",
    "new",
    "signup",
    "unknown",
  ]);
  expect(ids({ sort: "name-desc" })).toEqual([
    "new",
    "unknown",
    "signup",
    "old",
  ]);
  expect(entries[0].row).toBe(base);
});
