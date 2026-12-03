import { describe, expect, test } from "bun:test";
import { TZDate } from "@date-fns/tz";

import {
  composeSlotInstant,
  normalizeTimeString,
  resolveRowWindow,
  resolveTranscribedInterval,
  transcribedTimeInstant,
} from "./normalize";

const TZ = "America/Los_Angeles";

function windowFor(
  date: string,
  start: string,
  end: string,
  timezone = TZ,
): { startsAt: number; endsAt: number } {
  const [y, m, d] = date.split("-").map(Number);
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  const startsAt = new TZDate(y, m - 1, d, sh, sm, 0, timezone).getTime();
  let endsAt = new TZDate(y, m - 1, d, eh, em, 0, timezone).getTime();
  if (endsAt <= startsAt) endsAt += 24 * 60 * 60 * 1000;
  return { startsAt, endsAt };
}

describe("normalizeTimeString", () => {
  test.each([
    ["9", "09:00"],
    ["9am", "09:00"],
    ["9 AM", "09:00"],
    ["9:00 AM", "09:00"],
    ["9:30", "09:30"],
    ["930", "09:30"],
    ["930pm", "21:30"],
    ["9.30pm", "21:30"],
    ["12pm", "12:00"],
    ["12am", "00:00"],
    ["12:15 a.m.", "00:15"],
    ["14:00", "14:00"],
    ["0930", "09:30"],
    ["1730", "17:30"],
    ["23:59", "23:59"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeTimeString(input)).toBe(expected);
  });

  test.each([
    ["noon"],
    ["25:00"],
    ["9:75"],
    ["975"],
    ["13pm"],
    ["0am"],
    [""],
    ["  "],
    ["abc"],
    ["9::30"],
  ])("garbage %s -> null", (input) => {
    expect(normalizeTimeString(input)).toBeNull();
  });

  test("null and undefined -> null", () => {
    expect(normalizeTimeString(null)).toBeNull();
    expect(normalizeTimeString(undefined)).toBeNull();
  });
});

describe("composeSlotInstant", () => {
  test("composes on the slot's local date in the project timezone", () => {
    const window = windowFor("2026-06-15", "10:00", "12:00");
    const instant = composeSlotInstant(window, TZ, "11:00");
    expect(instant).toBe(new TZDate(2026, 5, 15, 11, 0, 0, TZ).getTime());
  });

  test("stays correct across the fall-back DST boundary", () => {
    // 2026-11-01 is the US fall-back date; the local day is 25 hours long.
    const window = windowFor("2026-11-01", "08:00", "17:00");
    const instant = composeSlotInstant(window, TZ, "15:00");
    expect(instant).toBe(new TZDate(2026, 10, 1, 15, 0, 0, TZ).getTime());
  });

  test("unreadable time -> null", () => {
    const window = windowFor("2026-06-15", "10:00", "12:00");
    expect(composeSlotInstant(window, TZ, "later")).toBeNull();
  });
});

describe("resolveRowWindow", () => {
  const window = windowFor("2026-06-15", "10:00", "14:00");

  test("null times stay unresolved", () => {
    const resolved = resolveRowWindow({
      window,
      timezone: TZ,
      timeIn: null,
      timeOut: null,
    });
    expect(resolved).toBeNull();
  });

  test("actual times outside the window are preserved for review", () => {
    const resolved = resolveRowWindow({
      window,
      timezone: TZ,
      timeIn: "8:00",
      timeOut: "8pm",
    });
    expect(resolved).toEqual({
      checkInMs: new TZDate(2026, 5, 15, 8, 0, 0, TZ).getTime(),
      checkOutMs: new TZDate(2026, 5, 15, 20, 0, 0, TZ).getTime(),
    });
  });

  test("in-window times are preserved", () => {
    const resolved = resolveRowWindow({
      window,
      timezone: TZ,
      timeIn: "10:30",
      timeOut: "1:30pm",
    });
    expect(resolved).toEqual({
      checkInMs: new TZDate(2026, 5, 15, 10, 30, 0, TZ).getTime(),
      checkOutMs: new TZDate(2026, 5, 15, 13, 30, 0, TZ).getTime(),
    });
  });

  test("overnight dates require explicit review", () => {
    const overnight = windowFor("2026-06-15", "22:00", "02:00");
    const resolved = resolveRowWindow({
      window: overnight,
      timezone: TZ,
      timeIn: "22:30",
      timeOut: "1:00am",
    });
    expect(resolved).toBeNull();
  });

  test("a complete interval after the session stays available for review", () => {
    const resolved = resolveRowWindow({
      window,
      timezone: TZ,
      timeIn: "3pm",
      timeOut: "4pm",
    });
    expect(resolved).not.toBeNull();
    if (!resolved) throw new Error("Expected actual attendance times");
    expect(resolved.checkOutMs - resolved.checkInMs).toBe(3600000);
  });

  test("unreadable time -> null", () => {
    const resolved = resolveRowWindow({
      window,
      timezone: TZ,
      timeIn: "??",
      timeOut: null,
    });
    expect(resolved).toBeNull();
  });
});

describe("transcribed clock evidence", () => {
  test("bare morning/evening clock hours stay unresolved", () => {
    const window = windowFor("2026-06-15", "10:00", "14:00");
    expect(transcribedTimeInstant(window, TZ, "9")).toBeNull();
    expect(transcribedTimeInstant(window, TZ, "1:30")).toBeNull();
    expect(transcribedTimeInstant(window, TZ, "9am")).toBe(
      "2026-06-15T16:00:00.000Z",
    );
  });
  test("repeated fall clock times stay unresolved without an offset", () => {
    const window = windowFor("2026-11-01", "00:00", "03:00");
    expect(transcribedTimeInstant(window, TZ, "1:30am")).toBeNull();
  });
});

describe("resolveTranscribedInterval", () => {
  /** The instant of a wall-clock time on the session's local date. */
  const at = (date: string, time: string, timezone = TZ) => {
    const [y, m, d] = date.split("-").map(Number);
    const [hours, minutes] = time.split(":").map(Number);
    return new Date(
      new TZDate(y, m - 1, d, hours, minutes, 0, timezone).getTime(),
    ).toISOString();
  };
  const DAY = "2026-06-15";
  const morning = windowFor(DAY, "09:00", "12:00");
  const evening = windowFor(DAY, "18:00", "21:00");
  const allDay = windowFor(DAY, "08:00", "20:00");

  test("bare times at a morning session can only be the morning", () => {
    expect(resolveTranscribedInterval(morning, TZ, "9:05", "12")).toEqual({
      checkIn: at(DAY, "09:05"),
      checkOut: at(DAY, "12:00"),
      meridiemAssumed: true,
    });
    expect(resolveTranscribedInterval(morning, TZ, "9", "11:30")).toEqual({
      checkIn: at(DAY, "09:00"),
      checkOut: at(DAY, "11:30"),
      meridiemAssumed: true,
    });
  });

  test("written AM and PM are used as written and are not an assumption", () => {
    expect(
      resolveTranscribedInterval(morning, TZ, "9:05 AM", "12:00 PM"),
    ).toEqual({
      checkIn: at(DAY, "09:05"),
      checkOut: at(DAY, "12:00"),
      meridiemAssumed: false,
    });
    expect(resolveTranscribedInterval(morning, TZ, "9a", "11.45am")).toEqual({
      checkIn: at(DAY, "09:00"),
      checkOut: at(DAY, "11:45"),
      meridiemAssumed: false,
    });
  });

  test("24-hour and zero-padded times count as explicit", () => {
    expect(resolveTranscribedInterval(morning, TZ, "09:05", "1145")).toEqual({
      checkIn: at(DAY, "09:05"),
      checkOut: at(DAY, "11:45"),
      meridiemAssumed: false,
    });
    expect(resolveTranscribedInterval(evening, TZ, "18:10", "20:45")).toEqual({
      checkIn: at(DAY, "18:10"),
      checkOut: at(DAY, "20:45"),
      meridiemAssumed: false,
    });
  });

  test("one bare time beside an explicit one is still flagged as assumed", () => {
    expect(resolveTranscribedInterval(morning, TZ, "9am", "12")).toEqual({
      checkIn: at(DAY, "09:00"),
      checkOut: at(DAY, "12:00"),
      meridiemAssumed: true,
    });
  });

  test("bare times at an evening session can only be the evening", () => {
    expect(resolveTranscribedInterval(evening, TZ, "6:10", "8:45")).toEqual({
      checkIn: at(DAY, "18:10"),
      checkOut: at(DAY, "20:45"),
      meridiemAssumed: true,
    });
  });

  test("compact handwritten times use the same session clues as times with a colon", () => {
    expect(resolveTranscribedInterval(evening, TZ, "615", "845")).toEqual({
      checkIn: at(DAY, "18:15"),
      checkOut: at(DAY, "20:45"),
      meridiemAssumed: true,
    });
  });

  test("a single in-session reading wins over one in the arrival margin", () => {
    expect(resolveTranscribedInterval(allDay, TZ, "7", null)).toEqual({
      checkIn: at(DAY, "19:00"),
      checkOut: null,
      meridiemAssumed: true,
    });
    expect(resolveTranscribedInterval(allDay, TZ, null, "7")).toEqual({
      checkIn: null,
      checkOut: at(DAY, "19:00"),
      meridiemAssumed: true,
    });
  });

  test("uses the one complete in-session visit before considering the margins", () => {
    const session = windowFor(DAY, "08:00", "18:00");
    expect(resolveTranscribedInterval(session, TZ, "8", "9")).toEqual({
      checkIn: at(DAY, "08:00"),
      checkOut: at(DAY, "09:00"),
      meridiemAssumed: true,
    });
    const longerSession = windowFor(DAY, "06:00", "21:00");
    expect(resolveTranscribedInterval(longerSession, TZ, "7", "8")).toEqual({
      checkIn: null,
      checkOut: null,
      meridiemAssumed: false,
    });
  });

  test("bare and explicit departures after midnight land on the next local date", () => {
    const overnight = windowFor(DAY, "23:00", "02:00");
    const expected = {
      checkIn: at(DAY, "23:00"),
      checkOut: at("2026-06-16", "01:00"),
    };
    expect(resolveTranscribedInterval(overnight, TZ, "11", "1")).toEqual({
      ...expected,
      meridiemAssumed: true,
    });
    expect(resolveTranscribedInterval(overnight, TZ, "11pm", "1am")).toEqual({
      ...expected,
      meridiemAssumed: false,
    });
    expect(resolveTranscribedInterval(overnight, TZ, "11", "12").checkOut).toBe(
      at("2026-06-16", "00:00"),
    );
  });

  test("a repeated fall hour stays ambiguous, including when a PM reading also fits", () => {
    const fall = windowFor("2026-11-01", "00:00", "14:00");
    expect(resolveTranscribedInterval(fall, TZ, "1:30", "2pm")).toEqual({
      checkIn: null,
      checkOut: at("2026-11-01", "14:00"),
      meridiemAssumed: false,
    });
    expect(
      resolveTranscribedInterval(fall, TZ, "1:30am", null).checkIn,
    ).toBeNull();
  });

  test("a nonexistent local clock time is left for review after a spring transition", () => {
    const spring = windowFor("2026-03-08", "00:00", "04:00");
    expect(resolveTranscribedInterval(spring, TZ, "2:30", "4")).toEqual({
      checkIn: null,
      checkOut: at("2026-03-08", "04:00"),
      meridiemAssumed: true,
    });
  });

  test("a pair resolves when only one reading leaves after arriving", () => {
    // 9 then 7 at an 8 AM to 8 PM session: 9 AM to 7 PM is the only order.
    expect(resolveTranscribedInterval(allDay, TZ, "9", "7")).toEqual({
      checkIn: at(DAY, "09:00"),
      checkOut: at(DAY, "19:00"),
      meridiemAssumed: true,
    });
    expect(resolveTranscribedInterval(allDay, TZ, "10", "2")).toEqual({
      checkIn: at(DAY, "10:00"),
      checkOut: at(DAY, "14:00"),
      meridiemAssumed: true,
    });
    // An explicit time on one side settles the other.
    expect(resolveTranscribedInterval(allDay, TZ, "7", "9am")).toEqual({
      checkIn: at(DAY, "07:00"),
      checkOut: at(DAY, "09:00"),
      meridiemAssumed: true,
    });
  });

  test("a pair with more than one ordered reading stays empty", () => {
    // 7 to 9 could be the morning, the evening, or 7 AM to 9 PM.
    expect(resolveTranscribedInterval(allDay, TZ, "7", "9")).toEqual({
      checkIn: null,
      checkOut: null,
      meridiemAssumed: false,
    });
  });

  test("a missing time out keeps the time in and leaves the out empty", () => {
    expect(resolveTranscribedInterval(morning, TZ, "9:05", null)).toEqual({
      checkIn: at(DAY, "09:05"),
      checkOut: null,
      meridiemAssumed: true,
    });
    expect(resolveTranscribedInterval(morning, TZ, "9:05 AM", "")).toEqual({
      checkIn: at(DAY, "09:05"),
      checkOut: null,
      meridiemAssumed: false,
    });
    expect(resolveTranscribedInterval(morning, TZ, undefined, "11:40")).toEqual(
      { checkIn: null, checkOut: at(DAY, "11:40"), meridiemAssumed: true },
    );
  });

  test("unreadable text stays empty without guessing", () => {
    expect(resolveTranscribedInterval(morning, TZ, "later", "??")).toEqual({
      checkIn: null,
      checkOut: null,
      meridiemAssumed: false,
    });
    expect(resolveTranscribedInterval(morning, TZ, "9:05", "smudge")).toEqual({
      checkIn: at(DAY, "09:05"),
      checkOut: null,
      meridiemAssumed: true,
    });
    expect(resolveTranscribedInterval(morning, TZ, null, null)).toEqual({
      checkIn: null,
      checkOut: null,
      meridiemAssumed: false,
    });
  });

  test("written times are never moved to the session's start or end", () => {
    // Early arrival and late departure inside the plausible margin.
    expect(resolveTranscribedInterval(morning, TZ, "8:40", "2:15")).toEqual({
      checkIn: at(DAY, "08:40"),
      checkOut: at(DAY, "14:15"),
      meridiemAssumed: true,
    });
    // Explicit times far outside the session are kept exactly as written.
    expect(resolveTranscribedInterval(morning, TZ, "6am", "8pm")).toEqual({
      checkIn: at(DAY, "06:00"),
      checkOut: at(DAY, "20:00"),
      meridiemAssumed: false,
    });
  });

  test("a bare time outside the plausible margin is left empty, not clamped", () => {
    // 6:00 is three hours before a 9 AM start and 18:00 six hours after noon.
    expect(resolveTranscribedInterval(morning, TZ, "6", "11")).toEqual({
      checkIn: null,
      checkOut: at(DAY, "11:00"),
      meridiemAssumed: true,
    });
    // The margin is inclusive: two hours early and three hours late.
    expect(resolveTranscribedInterval(morning, TZ, "7", "3")).toEqual({
      checkIn: at(DAY, "07:00"),
      checkOut: at(DAY, "15:00"),
      meridiemAssumed: true,
    });
    expect(resolveTranscribedInterval(morning, TZ, "6:59", "3:01")).toEqual({
      checkIn: null,
      checkOut: null,
      meridiemAssumed: false,
    });
  });

  test("a pair written out of order is kept for the reviewer", () => {
    expect(resolveTranscribedInterval(morning, TZ, "11", "9")).toEqual({
      checkIn: at(DAY, "11:00"),
      checkOut: at(DAY, "09:00"),
      meridiemAssumed: true,
    });
  });

  test("times are placed on the session's local date in its timezone", () => {
    const eastern = "America/New_York";
    const window = windowFor("2026-01-10", "13:00", "16:00", eastern);
    expect(resolveTranscribedInterval(window, eastern, "1:05", "4")).toEqual({
      checkIn: at("2026-01-10", "13:05", eastern),
      checkOut: at("2026-01-10", "16:00", eastern),
      meridiemAssumed: true,
    });
    expect(
      resolveTranscribedInterval(window, eastern, "1:05", "4").checkIn,
    ).toBe("2026-01-10T18:05:00.000Z");
  });

  test("transcribedTimeInstant still leaves a bare clock hour unresolved", () => {
    expect(transcribedTimeInstant(morning, TZ, "9:05")).toBeNull();
    expect(transcribedTimeInstant(morning, TZ, "9:05 AM")).toBe(
      at(DAY, "09:05"),
    );
  });
});
