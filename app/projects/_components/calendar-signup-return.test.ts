import { expect, test } from "bun:test";
import {
  calendarSignupReturn,
  readCalendarSignupReturn,
  takeCalendarSignupReturn,
} from "./calendar-signup-return";

const current = {
  projectId: "cleanup",
  userId: "volunteer",
  remainingSlots: { morning: 2, evening: 0 },
};
const saved = calendarSignupReturn("cleanup", "volunteer", "morning", 100);

test("calendar return requires the same project, signed-in volunteer and available slot", () => {
  expect(readCalendarSignupReturn(saved, current, 101)).toBe("morning");
  expect(
    readCalendarSignupReturn(saved, { ...current, projectId: "garden" }, 101),
  ).toBeNull();
  expect(
    readCalendarSignupReturn(saved, { ...current, userId: "other" }, 101),
  ).toBeNull();
  for (const id of ["evening", "deleted", "toString", "__proto__"]) {
    expect(
      readCalendarSignupReturn(
        calendarSignupReturn("cleanup", "volunteer", id, 100),
        current,
        101,
      ),
    ).toBeNull();
  }
});

test("stale, malformed and unscoped session data cannot reopen the dialog", () => {
  expect(readCalendarSignupReturn(saved, current, 99)).toBeNull();
  expect(
    readCalendarSignupReturn(saved, current, 100 + 31 * 60_000),
  ).toBeNull();
  for (const value of [
    "null",
    "[",
    "{}",
    JSON.stringify({
      projectId: "cleanup",
      scheduleId: "morning",
      returnToModal: true,
    }),
    " ".repeat(2050) + saved,
  ])
    expect(readCalendarSignupReturn(value, current, 101)).toBeNull();
});

test("only calendar callbacks consume the saved signup and errors never reopen it", () => {
  let pending: string | null = saved;
  const take = (query: string) =>
    takeCalendarSignupReturn(new URLSearchParams(query), {
      getItem: (key) => (key === "signupModalState" ? pending : null),
      removeItem: (key) => {
        expect(key).toBe("signupModalState");
        pending = null;
      },
    });
  expect(take("tab=details")).toBeNull();
  expect(pending).toBe(saved);
  expect(take("error=access_denied")).toBeNull();
  expect(take("success=connected")).toBeNull();
  pending = saved;
  expect(take("success=connected&error=expired_state")).toBeNull();
  expect(pending).toBeNull();
  pending = saved;
  expect(take("success=connected")).toBe(saved);
  expect(take("success=connected")).toBeNull();
});
