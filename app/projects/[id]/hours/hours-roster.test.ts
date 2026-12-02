import { describe, expect, test } from "bun:test";
import type { Project } from "@/types";
import {
  HOURS_PAGE_STEP,
  HOURS_PAGE_THRESHOLD,
  buildHoursRoster,
  countHoursRows,
  createVisitTimeFormatter,
  filterHoursRows,
  hoursRowBucket,
  pageHoursRows,
  visitLines,
} from "./hours-roster";
import type { AttendanceHoursSignup, HoursWindow } from "./useHoursAttendance";
import { buildHoursSessions } from "./useHoursSessions";

// 9:00 to 12:00 in Los Angeles on Oct 1, 2026 (PDT, UTC-7).
const start = "2026-10-01T16:00:00.000Z";
const end = "2026-10-01T19:00:00.000Z";
const window: HoursWindow = {
  startsAt: Date.parse(start),
  endsAt: Date.parse(end),
};
const timezone = "America/Los_Angeles";
const project = {
  id: "project",
  event_type: "oneTime",
  published: {},
  schedule: {
    oneTime: { date: "2026-10-01", startTime: "09:00", endTime: "12:00" },
  },
} as unknown as Project;

const signup = (
  id: string,
  patch: Partial<AttendanceHoursSignup> = {},
): AttendanceHoursSignup =>
  ({
    id,
    project_id: "project",
    schedule_id: "oneTime",
    attendance_revision: 0,
    status: "attended",
    user_id: id,
    anonymous_id: null,
    check_in_time: start,
    check_out_time: end,
    created_at: start,
    profile: { full_name: id, email: `${id.toLowerCase()}@example.test` },
    certificates: [],
    project_attendance_intervals: [],
    ...patch,
  }) as AttendanceHoursSignup;
const awarded = (id: string) =>
  signup(id, {
    certificates: [
      {
        id: `${id}-certificate`,
        credited_minutes: 150,
        event_start: start,
        event_end: end,
        attendance_revision: 1,
        type: "verified",
        canResendCorrection: false,
      },
    ],
  });
const missing = (id: string) =>
  signup(id, { check_in_time: null, check_out_time: null });

// Intl may separate "AM" with a narrow no-break space.
const plain = (value: string | null) => value?.replace(/\s/gu, " ") ?? null;

describe("Hours row buckets", () => {
  test("derive needs review, ready, and awarded from loaded attendance", () => {
    expect(hoursRowBucket(missing("Missing"), window)).toBe("review");
    expect(
      hoursRowBucket(
        signup("Early", { check_in_time: "2026-10-01T15:00:00.000Z" }),
        window,
      ),
    ).toBe("review");
    expect(hoursRowBucket(signup("Ready"), window)).toBe("ready");
    expect(hoursRowBucket(awarded("Awarded"), window)).toBe("awarded");
  });

  test("order needs review first, then ready, then awarded, each by name", () => {
    const rows = buildHoursRoster(
      [
        awarded("Avery"),
        signup("Zane"),
        missing("Morgan"),
        signup("Blake"),
        missing("Casey"),
      ],
      window,
    );
    expect(rows.map((row) => [row.bucket, row.name])).toEqual([
      ["review", "Casey"],
      ["review", "Morgan"],
      ["ready", "Blake"],
      ["ready", "Zane"],
      ["awarded", "Avery"],
    ]);
    expect(rows.find((row) => row.name === "Avery")?.minutes).toBe(150);
    expect(rows.find((row) => row.name === "Blake")?.minutes).toBe(180);
    expect(rows.find((row) => row.name === "Casey")?.minutes).toBeNull();
  });

  test("count and filter each bucket", () => {
    const rows = buildHoursRoster(
      [awarded("A"), awarded("B"), signup("C"), missing("D")],
      window,
    );
    expect(countHoursRows(rows)).toEqual({
      all: 4,
      review: 1,
      ready: 1,
      awarded: 2,
      paper: 0,
    });
    expect(filterHoursRows(rows, "awarded").map((row) => row.name)).toEqual([
      "A",
      "B",
    ]);
    expect(filterHoursRows(rows, "review").map((row) => row.name)).toEqual([
      "D",
    ]);
    expect(filterHoursRows(rows, "all")).toHaveLength(4);
  });

  test("explain a review only when the times do not already say why", () => {
    const [outside] = buildHoursRoster(
      [signup("Early", { check_in_time: "2026-10-01T15:00:00.000Z" })],
      window,
    );
    expect(outside.issue).toBe("Outside the session time");
    const [halfMissing] = buildHoursRoster(
      [signup("Half", { check_out_time: null })],
      window,
    );
    expect(halfMissing.issue).toBeNull();
    const [backwards] = buildHoursRoster(
      [signup("Backwards", { check_out_time: "2026-10-01T15:30:00.000Z" })],
      window,
    );
    expect(backwards.issue).toBe("Ends before it starts");
  });
});

describe("Compact visit times", () => {
  const format = createVisitTimeFormatter(timezone, window.startsAt);

  test("show the clock only on the session's own day", () => {
    expect(plain(format("2026-10-01T15:53:00.000Z"))).toBe("8:53 AM");
    expect(plain(format("2026-10-02T18:44:00.000Z"))).toBe("Oct 2, 11:44 AM");
    expect(format(null)).toBeNull();
    expect(format("not a date")).toBeNull();
  });

  test("use the session's local day, not the UTC day", () => {
    // 5:30 PM Oct 1 in Los Angeles is already Oct 2 in UTC.
    expect(plain(format("2026-10-02T00:30:00.000Z"))).toBe("5:30 PM");
  });

  test("add a date to every time when the session has no window", () => {
    const undated = createVisitTimeFormatter(timezone, null);
    expect(plain(undated("2026-10-01T15:53:00.000Z"))).toBe("Oct 1, 8:53 AM");
  });

  test("label visits only when there is more than one", () => {
    const one = visitLines([{ checkIn: start, checkOut: end }], format);
    expect(
      one.map((line) => [line.label, plain(line.start), plain(line.end)]),
    ).toEqual([[null, "9:00 AM", "12:00 PM"]]);
    const two = visitLines(
      [
        { checkIn: start, checkOut: "2026-10-01T17:00:00.000Z" },
        { checkIn: "2026-10-01T18:00:00.000Z", checkOut: null },
      ],
      format,
    );
    expect(
      two.map((line) => [line.label, plain(line.start), plain(line.end)]),
    ).toEqual([
      ["Visit 1", "9:00 AM", "10:00 AM"],
      ["Visit 2", "11:00 AM", null],
    ]);
  });

  test("a lone visit with no readable times collapses to no lines", () => {
    expect(visitLines([{ checkIn: null, checkOut: null }], format)).toEqual([]);
    expect(visitLines([], format)).toEqual([]);
  });
});

describe("Paging long sessions", () => {
  const numbers = (count: number) =>
    Array.from({ length: count }, (_, index) => index);

  test("small sessions render whole", () => {
    const page = pageHoursRows(numbers(HOURS_PAGE_THRESHOLD), 0);
    expect(page.shown).toBe(HOURS_PAGE_THRESHOLD);
    expect(page.nextStep).toBe(0);
  });

  test("large sessions grow in steps until every row shows", () => {
    const rows = numbers(190);
    let page = pageHoursRows(rows, 0);
    expect([page.shown, page.total, page.nextStep]).toEqual([
      HOURS_PAGE_STEP,
      190,
      HOURS_PAGE_STEP,
    ]);
    page = pageHoursRows(rows, page.shown + HOURS_PAGE_STEP);
    expect(page.shown).toBe(100);
    page = pageHoursRows(rows, 150);
    expect(page.nextStep).toBe(40);
    page = pageHoursRows(rows, 200);
    expect([page.shown, page.nextStep, page.rows.length]).toEqual([
      190, 0, 190,
    ]);
  });

  test("search and filter apply to the whole session before paging", () => {
    const signups = [
      ...Array.from({ length: 70 }, (_, index) =>
        missing(`Review ${String(index).padStart(2, "0")}`),
      ),
      ...Array.from({ length: 70 }, (_, index) =>
        awarded(`Awarded ${String(index).padStart(2, "0")}`),
      ),
    ];
    const [session] = buildHoursSessions({
      project,
      signups,
      windows: { oneTime: window },
      searchTerm: "6",
      now: window.endsAt + 86400000,
    });
    const rows = buildHoursRoster(session.visibleAttendees, session.window);
    // "6" matches 06, 16, 26, 36, 46, 56, 60-69 in each half: 16 + 16.
    expect(countHoursRows(rows)).toEqual({
      all: 32,
      review: 16,
      ready: 0,
      awarded: 16,
      paper: 0,
    });
    const awardedPage = pageHoursRows(filterHoursRows(rows, "awarded"), 0);
    expect(awardedPage.rows.map((row) => row.name)).toContain("Awarded 69");
    expect(awardedPage.nextStep).toBe(0);
    const [unsearched] = buildHoursSessions({
      project,
      signups,
      windows: { oneTime: window },
      searchTerm: "",
      now: window.endsAt + 86400000,
    });
    const all = buildHoursRoster(unsearched.visibleAttendees, window);
    const reviewPage = pageHoursRows(filterHoursRows(all, "review"), 0);
    expect([reviewPage.shown, reviewPage.total]).toEqual([50, 70]);
    expect(reviewPage.rows.every((row) => row.bucket === "review")).toBe(true);
  });
});
