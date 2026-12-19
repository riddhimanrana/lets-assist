import { expect, test } from "bun:test";
import {
  formatHours,
  memberHoursFilenamePeriod,
  memberHoursQueryPeriod,
} from "./members-shared";

test.each([
  [2026, 2, 8],
  [2026, 10, 1],
  [2028, 1, 29],
  [2026, 11, 31],
])(
  "member hours include the full last local day across clock and calendar changes (%i-%i-%i)",
  (year, month, day) => {
    const from = new Date(year, month, day, 14, 30);
    const to = new Date(year, month, day, 23, 59);
    const expected = {
      from: new Date(year, month, day),
      to: new Date(year, month, day + 1),
    };
    expect(memberHoursQueryPeriod({ from })).toEqual(expected);
    expect(memberHoursQueryPeriod({ from, to })).toEqual(expected);
    expect(from.getHours()).toBe(14);
    expect(to.getHours()).toBe(23);
  },
);

test("both downloads name the actual days shown in the picker", () => {
  const from = new Date(2026, 7, 1);
  const to = new Date(2026, 11, 31);
  expect(memberHoursQueryPeriod(undefined)).toBeUndefined();
  expect(memberHoursQueryPeriod({ from, to })?.to).toEqual(
    new Date(2027, 0, 1),
  );
  expect(memberHoursFilenamePeriod({ from, to })).toBe(
    "2026-08-01-to-2026-12-31",
  );
  expect(memberHoursFilenamePeriod({ from })).toBe("2026-08-01-to-2026-08-01");
  expect(formatHours(1.99999999999)).toBe("2h");
  expect(formatHours(2.75)).toBe("2h 45m");
});
