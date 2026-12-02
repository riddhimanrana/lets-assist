// How pages are read and tied to printed sheets. Run in a child process so
// provider mocks cannot leak into other unit suites.
import assert from "node:assert/strict";
import type { PaperSignupRow } from "@/lib/ai/paper-signup-schema";
import {
  FAST,
  QUALITY,
  assertNoCredit,
  batch,
  control,
  downloads,
  extraction,
  field,
  modelCalls,
  photo,
  primaryOutages,
  projectId,
  readDelays,
  reads,
  row,
  scan,
  signup,
  stored,
  tables,
} from "./route-behavior.setup.fixture";

const scenario = process.argv[2];
if (scenario === "fallback") {
  const first = photo(1, extraction([row()]));
  const second = photo(
    2,
    extraction([
      {
        ...row(),
        name: field("Second Fictional Volunteer"),
        email: field("second-volunteer@example.test"),
      },
    ]),
  );
  primaryOutages.add(first.object_path);
  const response = await scan();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.warnings, ["image_1_fallback"]);
  assert.deepEqual(body.modelsUsed, [QUALITY, FAST]);
  assert.deepEqual(
    modelCalls.filter((call) => call.path === first.object_path),
    [
      { model: QUALITY, path: first.object_path },
      { model: FAST, path: first.object_path },
    ],
    "The backup reads a page only after the primary reader failed on it",
  );
  assert.deepEqual(
    modelCalls.filter((call) => call.path === second.object_path),
    [{ model: QUALITY, path: second.object_path }],
  );
  assert.equal(batch.status, "review");
  assert.equal(
    batch.extraction_error,
    "image_1_fallback",
    "The page the backup read is named for the coordinator to check",
  );
  assert.deepEqual(batch.models_used, [QUALITY, FAST]);
  const [fromBackup, fromPrimary] = tables.project_paper_scan_rows;
  assert.equal(fromBackup.image_id, first.id);
  assert.equal(fromBackup.model_id, FAST);
  assert.equal(fromPrimary.image_id, second.id);
  assert.equal(fromPrimary.model_id, QUALITY);
  assertNoCredit();
} else if (scenario === "page-order") {
  // Six pages read four at a time; the first page is the slowest to return.
  const images = Array.from({ length: 6 }, (_, index) => {
    const doubtful = row();
    // A shaky read used to trigger a second model. It no longer does.
    doubtful.rowConfidence = 0.2;
    doubtful.name = {
      value: `Fictional Volunteer ${index + 1}`,
      confidence: 0.3,
    };
    doubtful.email = field(`page-${index + 1}@example.test`);
    const image = photo(index + 1, extraction([doubtful]));
    readDelays.set(image.object_path, 60 - index * 10);
    return image;
  });
  const response = await scan();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).warnings, []);
  assert.equal(batch.extraction_error, null);
  assert.deepEqual(
    downloads,
    images.map((image) => image.object_path),
  );
  assert.equal(control.mostReadsInFlight, 4, "Pages are read four at a time");
  assert.deepEqual(
    modelCalls.map((call) => call.model),
    images.map(() => QUALITY),
    "Each page is read once, by the primary reader",
  );
  assert.deepEqual(batch.models_used, [QUALITY]);
  assert.deepEqual(
    tables.project_paper_scan_rows.map((staged) => [
      staged.sheet_row_number,
      staged.image_id,
      staged.name,
      stored(staged).reviewHints?.photoNumber,
    ]),
    images.map((image, index) => [
      index + 1,
      image.id,
      `Fictional Volunteer ${index + 1}`,
      index + 2,
    ]),
    "Rows are staged in page order whatever order the reads finish in",
  );
  assertNoCredit();
} else if (scenario === "printed-code" || scenario === "other-session") {
  const sheetId = "5ae7c0de-0000-4000-8000-000000000005";
  const inSession = scenario === "printed-code";
  const printed = signup("signup-printed", "Printed Volunteer");
  const twins = [
    signup("signup-twin-a", "Shared Fictional Name"),
    signup("signup-twin-b", "Shared Fictional Name"),
  ];
  tables.project_attendance_print_sheets.push({
    id: sheetId,
    project_id: projectId,
    schedule_id: inSession ? "default" : "another-session",
    created_at: "2026-09-19T00:00:00Z",
  });
  tables.project_attendance_print_rows.push(
    ...[printed, ...twins].map((entry, index) => ({
      sheet_id: sheetId,
      project_id: projectId,
      row_reference: `${index}`.padStart(12, "0"),
      signup_id: entry.id,
      row_kind: "signup",
      row_number: index + 1,
      printed_name: entry.profiles.full_name,
    })),
  );
  const typeset = (name: string, printedRowNumber: number): PaperSignupRow => ({
    ...row("9:10", "11:50"),
    name: field(name),
    email: field(null),
    namePrinted: true,
    printedRowNumber,
    intervals: undefined,
  });
  const unmarked: PaperSignupRow = {
    ...typeset("Absent, Fictional", 2),
    timeIn: field(null),
    timeOut: field(null),
  };
  const page = (rows: PaperSignupRow[], pageNumber: number) =>
    extraction(rows, true, { sheetCode: "5AE7-C0DE", pageNumber });
  const first = photo(1, page([typeset("Volunteer, Printed", 1), unmarked], 1));
  // The second photo's code lost a character to glare.
  const second = photo(2, {
    ...page([typeset("Name, Shared Fictional", 3)], 2),
    sheetCode: "5AE7-C0D3",
  });
  const signupsBefore = structuredClone(tables.project_signups);
  const response = await scan();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(
    body.rowCount,
    2,
    "The typeset line nobody wrote beside is dropped",
  );
  assert.deepEqual(
    body.warnings,
    inSession ? [] : ["image_1_other_session", "image_2_other_session"],
  );
  assert.equal(
    batch.extraction_error,
    inSession ? null : "image_1_other_session,image_2_other_session",
  );
  assert.equal(batch.status, "review");
  assert.equal(
    reads.filter((read) => read.table === "project_attendance_print_sheets")
      .length,
    1,
    "The project's printed sheets are listed once for the whole batch",
  );
  assert.equal(
    reads.filter((read) => read.table === "project_attendance_print_rows")
      .length,
    inSession ? 1 : 0,
    inSession
      ? "Two photos of one sheet share one roster read"
      : "Another session's roster is never read",
  );
  const [verified, shared] = tables.project_paper_scan_rows;
  assert.equal(verified.image_id, first.id);
  assert.equal(shared.image_id, second.id);
  assert.deepEqual(stored(verified).reviewHints, {
    photoNumber: 2,
    pageNumber: 1,
    printedRowNumber: 1,
    printedRoster: inSession,
    meridiemAssumed: true,
    otherSession: !inSession,
  });
  assert.deepEqual(
    stored(verified).transcribed,
    typeset("Volunteer, Printed", 1),
  );
  assert.equal(verified.match_signup_id, printed.id);
  assert.equal(verified.match_user_id, printed.user_id);
  assert.deepEqual(
    [verified.match_score, verified.match_reasons],
    inSession ? [1, ["printed_roster"]] : [0.85, ["swapped_name"]],
  );
  assert.deepEqual(verified.attendance_intervals, [
    {
      checkIn: "2026-09-20T16:10:00.000Z",
      checkOut: "2026-09-20T18:50:00.000Z",
    },
  ]);
  assert.equal(verified.decision, "include");
  // Two signups were printed under one name: the page cannot say which.
  assert.equal(stored(shared).reviewHints?.printedRoster, false);
  assert.equal(stored(shared).reviewHints?.otherSession, !inSession);
  assert.equal(stored(shared).reviewHints?.pageNumber, 2);
  assert.equal(shared.outcome_detail, "ambiguous_name_match");
  assert.equal(shared.decision, "pending");
  assert.ok(!(shared.match_reasons as string[]).includes("printed_roster"));
  assertNoCredit(signupsBefore);
} else {
  throw new Error(`Unknown scenario: ${scenario}`);
}
