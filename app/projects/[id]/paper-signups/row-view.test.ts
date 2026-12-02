import { expect, test } from "bun:test";
import { hasPersistedAttendance } from "@/lib/projects/paper-signup/review-state";
import { triageReviewRow } from "@/lib/projects/paper-signup/review-triage";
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

test("a hard-to-read second visit keeps a line out of bulk confirmation", () => {
  const clear = { value: "9:00", confidence: 0.98 };
  const row = paperRowView({
    id: "row",
    outcome: "pending",
    sheet_row_number: 1,
    attendance_intervals: [
      { checkIn: "2026-04-18T16:00:00Z", checkOut: "2026-04-18T17:00:00Z" },
      { checkIn: "2026-04-18T20:00:00Z", checkOut: "2026-04-18T21:40:00Z" },
    ],
    raw_extraction: {
      name: { value: "Robin Alder", confidence: 0.99 },
      timeIn: clear,
      timeOut: { value: "10:00", confidence: 0.97 },
      intervals: [
        { timeIn: clear, timeOut: { value: "10:00", confidence: 0.97 } },
        {
          timeIn: { value: "1:00", confidence: 0.95 },
          timeOut: { value: "2:4?", confidence: 0.41 },
        },
      ],
    },
  });
  expect(row.fieldConfidence.timeIn).toBe(0.95);
  expect(row.fieldConfidence.timeOut).toBe(0.41);
  const triage = triageReviewRow(
    {
      ...row,
      matchSignupId: "signup",
      matchReasons: ["printed_roster"],
      hints: {
        printedRoster: true,
        meridiemAssumed: false,
        otherSession: false,
      },
    },
    null,
  );
  expect(triage.bucket).toBe("attention");
  expect(triage.issues.map((issue) => issue.code)).toContain("unclear_time");
});

test("an unread later visit does not lower a clear line's confidence", () => {
  const row = paperRowView({
    id: "row",
    raw_extraction: {
      timeIn: { value: "9:00", confidence: 0.98 },
      timeOut: { value: "12:00", confidence: 0.96 },
      intervals: [
        {
          timeIn: { value: "9:00", confidence: 0.98 },
          timeOut: { value: "12:00", confidence: 0.96 },
        },
        {
          timeIn: { value: null, confidence: 0 },
          timeOut: { value: null, confidence: 0 },
        },
      ],
    },
  });
  expect(row.fieldConfidence.timeIn).toBe(0.98);
  expect(row.fieldConfidence.timeOut).toBe(0.96);
});

for (const key of ["timeIn", "timeOut"] as const) {
  test(`a zero-confidence ${key} is retained on the first and later visits`, () => {
    const clear = { value: "9:00", confidence: 0.98 };
    const unclear = { value: "9:05", confidence: 0 };
    for (const raw of [
      { [key]: unclear },
      { [key]: clear, intervals: [{ [key]: clear }, { [key]: unclear }] },
      { [key]: unclear, intervals: [{ [key]: clear }] },
    ]) {
      expect(paperRowView({ raw_extraction: raw }).fieldConfidence[key]).toBe(
        0,
      );
    }
  });
}

test("a manual row or blank scanned time has no reading to score", () => {
  const blank = { value: null, confidence: 0.99 };
  for (const raw of [
    null,
    {},
    { timeIn: blank, intervals: [{ timeOut: blank }] },
  ]) {
    const { timeIn, timeOut } = paperRowView({
      raw_extraction: raw,
    }).fieldConfidence;
    expect(timeIn).toBeNull();
    expect(timeOut).toBeNull();
  }
});

test("a transcribed time without a usable score needs review", () => {
  for (const score of [undefined, "unknown"]) {
    const row = paperRowView({
      raw_extraction: { timeIn: { value: "9:00", confidence: score } },
    });
    expect(row.fieldConfidence.timeIn).toBe(0);
  }
});
