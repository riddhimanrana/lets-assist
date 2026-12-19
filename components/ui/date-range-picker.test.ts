import { expect, test } from "bun:test";
import { quickDateRanges, formatDateRangeLabel } from "./date-range-picker";
import { format } from "date-fns";

test("date presets map to inclusive local dates and All dates has no arbitrary starting year", () => {
  const ranges = quickDateRanges(new Date(2028, 2, 2, 19));
  const preset = (key: string) =>
    ranges.find((item) => item.key === key)?.range;
  const dates = (key: string) =>
    Object.values(preset(key)!).map((day) => format(day, "yyyy-MM-dd"));
  expect(dates("last-month")).toEqual(["2028-02-01", "2028-02-29"]);
  expect(dates("academic-year")).toEqual(["2027-08-01", "2028-07-31"]);
  expect(dates("today")).toEqual(["2028-03-02", "2028-03-02"]);
  expect(dates("last-6-months")).toEqual(["2027-09-02", "2028-03-02"]);
  expect(ranges.find((item) => item.key === "lifetime")).toMatchObject({
    label: "All dates",
    range: undefined,
  });
  expect(formatDateRangeLabel({ from: new Date(1999, 10, 9) })).toBe(
    "Nov 9, 1999",
  );
});
