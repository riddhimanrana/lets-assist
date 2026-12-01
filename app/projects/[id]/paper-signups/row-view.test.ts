import { expect, test } from "bun:test";
import { hasPersistedAttendance } from "@/lib/projects/paper-signup/review-state";
import { paperRowView, REVIEW_ROW_COLUMNS } from "./row-view";

test("saved attendance survives pending outcomes in server review data", () => {
  for (const stored of [
    { committed_signup_id: "signup" },
    { project_paper_roster_entries: [{ id: "roster" }] },
    { project_paper_roster_entries: { id: "roster" } },
  ]) {
    const row = paperRowView({ id: "row", outcome: "pending", ...stored });
    expect(row.savedAttendance).toBe(true);
    expect(hasPersistedAttendance(row)).toBe(true);
  }
  expect(REVIEW_ROW_COLUMNS).toContain("committed_signup_id");
  expect(REVIEW_ROW_COLUMNS).toContain("project_paper_roster_entries(id)");
});

test("an unsaved draft remains discardable without exposing roster IDs", () => {
  const row = paperRowView({
    id: "row",
    outcome: "pending",
    committed_signup_id: null,
    project_paper_roster_entries: [],
  });
  expect(row.savedAttendance).toBe(false);
  expect(hasPersistedAttendance(row)).toBe(false);
  expect(row).not.toHaveProperty("project_paper_roster_entries");
});

test("a combined source does not imply saved attendance in server review data", () => {
  const row = paperRowView({
    id: "source-row",
    outcome: "skipped",
    outcome_detail: "combined_into:target-row",
    committed_signup_id: null,
    project_paper_roster_entries: [],
  });
  expect(row.savedAttendance).toBe(false);
  expect(hasPersistedAttendance(row)).toBe(false);
});

test("review hints recorded while staging are exposed to the review screen", () => {
  const row = paperRowView({
    id: "row",
    raw_extraction: {
      name: { value: "Fictional Volunteer", confidence: 0.97 },
      timeIn: { value: "9:05", confidence: 0.94 },
      timeOut: { value: "12", confidence: 0.61 },
      reviewHints: {
        photoNumber: 2,
        pageNumber: 3,
        printedRowNumber: 41,
        printedRoster: true,
        meridiemAssumed: true,
        otherSession: false,
      },
    },
  });
  expect(row.hints).toEqual({
    photoNumber: 2,
    pageNumber: 3,
    printedRowNumber: 41,
    printedRoster: true,
    meridiemAssumed: true,
    otherSession: false,
  });
  // The hints sit beside the model's output without disturbing it.
  expect(row.fieldConfidence).toEqual({
    name: 0.97,
    email: 0,
    phone: 0,
    timeIn: 0.94,
    timeOut: 0.61,
  });
});

test("rows without stored hints, such as manual rows, have none", () => {
  expect(paperRowView({ id: "row" }).hints).toBeNull();
  expect(paperRowView({ id: "row", raw_extraction: null }).hints).toBeNull();
  expect(
    paperRowView({
      id: "row",
      raw_extraction: { name: { value: "Fictional", confidence: 1 } },
    }).hints,
  ).toBeNull();
});

test("malformed stored hints never become facts shown to the organizer", () => {
  const row = paperRowView({
    id: "row",
    raw_extraction: {
      reviewHints: {
        photoNumber: "2",
        pageNumber: null,
        printedRoster: "true",
        meridiemAssumed: 1,
      },
    },
  });
  expect(row.hints).toEqual({
    photoNumber: null,
    pageNumber: null,
    printedRowNumber: null,
    printedRoster: false,
    meridiemAssumed: false,
    otherSession: false,
  });
});
