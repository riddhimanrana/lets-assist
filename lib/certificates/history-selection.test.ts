import { expect, test } from "bun:test";
import { selectHistory, historyFilename } from "./history-selection";

const records = [
  {
    id: "tokyo",
    project_title: "Beach cleanup",
    organization_name: "Café volunteers",
    event_start: "2026-10-12T23:00:00Z",
    projects: { project_timezone: "Asia/Tokyo" },
  },
  {
    id: "pacific",
    project_title: "Beach cleanup",
    event_start: "2026-10-12T23:00:00Z",
    projects: { project_timezone: "America/Los_Angeles" },
  },
  {
    id: "self",
    project_location: "High Street",
    event_start: "2026-10-13T19:00:00Z",
    event_timezone: "America/Los_Angeles",
    type: "self-reported",
  },
  { id: "old", event_start: "2019-11-04T23:00:00Z", event_timezone: "UTC" },
  { id: "broken", event_start: "not a date" },
];
test("a single date stays a single service day across the list, export and download name", () => {
  const filters = { search: "", range: { from: new Date(2026, 9, 13) } };
  expect(selectHistory(records, filters).map((row) => row.id)).toEqual([
    "tokyo",
    "self",
  ]);
  expect(selectHistory(records, { ...filters, search: " BEACH " })).toEqual([
    records[0],
  ]);
  expect(selectHistory(records, { ...filters, search: "high street" })).toEqual(
    [records[2]],
  );
  expect(historyFilename(filters)).toEqual("volunteer-hours-2026-10-13.csv");
  expect(historyFilename({ ...filters, search: "personal detail" })).toEqual(
    "volunteer-hours-filtered-2026-10-13.csv",
  );
});
test("ranges include both dates, support accents, and exclude malformed dates", () => {
  const filters = {
    search: "",
    range: { from: new Date(2026, 9, 12), to: new Date(2026, 9, 13) },
  };
  expect(selectHistory(records, filters)).toEqual(records.slice(0, 3));
  expect(selectHistory(records, { ...filters, search: "cafe" })).toEqual([
    records[0],
  ]);
  expect(historyFilename(filters)).toBe(
    "volunteer-hours-2026-10-12-to-2026-10-13.csv",
  );
  expect(selectHistory(records, { search: "" })).toBe(records);
});
