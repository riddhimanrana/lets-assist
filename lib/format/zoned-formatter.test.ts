import { expect, test } from "bun:test";
import { zonedFormatter } from "./zoned-formatter";

test("reuses a style by zone while observing each instant's DST rules", () => {
  const clock = zonedFormatter("en-US", {
    hour: "numeric",
    timeZoneName: "short",
  });
  const ny = clock("America/New_York");
  expect(ny).toBe(clock("America/New_York"));
  expect(ny).not.toBe(clock("Asia/Tokyo"));
  expect(ny.format(new Date("2026-11-01T05:30:00Z"))).toContain("EDT");
  expect(ny.format(new Date("2026-11-01T06:30:00Z"))).toContain("EST");
  expect(() => clock("not-a-zone")).toThrow(RangeError);
  expect(clock("America/New_York")).toBe(ny);
});

test("a long series of zones evicts the oldest formatter without changing the result", () => {
  const dates = zonedFormatter("en-US", { year: "numeric" });
  const original = dates("UTC");
  for (const zone of Intl.supportedValuesOf("timeZone").slice(0, 40))
    dates(zone);
  expect(dates("UTC")).not.toBe(original);
  expect(dates("UTC").format(0)).toBe(original.format(0));
});
