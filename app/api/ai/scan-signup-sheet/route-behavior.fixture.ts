// Run in a child process so provider mocks cannot leak into other unit suites.
import assert from "node:assert/strict";
import {
  FAST,
  QUALITY,
  aiCalls,
  assertNoCredit,
  batch,
  batchId,
  control,
  downloads,
  extraction,
  field,
  missingPhotos,
  modelCalls,
  outputs,
  photo,
  projectId,
  reads,
  row,
  scan,
  stored,
  tables,
  userId,
  writes,
} from "./route-behavior.setup.fixture";

const scenario = process.argv[2];
if (scenario.startsWith("revoked-")) {
  const project = tables.projects[0];
  const membership = {
    organization_id: "fictional-org",
    user_id: userId,
    role: "staff",
    status: "active",
  };
  project.creator_id = "other-creator";
  project.organization_id = membership.organization_id;
  project.can_be_managed_by_staff = true;
  tables.organization_members.push(membership);
  photo(1, extraction(scenario === "revoked-blank" ? [] : [row()]));
  const revoke = () => {
    if (scenario === "revoked-session") control.currentUserId = null;
    else if (scenario === "revoked-identity")
      control.currentUserId = "different-user";
    else if (scenario === "revoked-staff-setting")
      project.can_be_managed_by_staff = false;
    else if (scenario === "revoked-project-org")
      project.organization_id = "different-org";
    else membership.status = "inactive";
  };
  if (scenario === "revoked-before-settlement") control.afterStaging = revoke;
  else control.duringExtraction = revoke;
  const response = await scan();
  assert.equal(response.status, scenario === "revoked-session" ? 401 : 403);
  assert.equal(
    batch.status,
    "failed",
    "Release claim without granting review access",
  );
  assert.equal(batch.extraction_claim_id, null);
  assert.equal(
    tables.project_paper_scan_rows.length,
    scenario === "revoked-before-settlement" ? 1 : 0,
  );
  assert.equal(
    tables.project_paper_scan_images.length,
    1,
    "Keep photos available to an authorized coordinator",
  );
  assertNoCredit();
} else if (
  [
    "large-roster",
    "printed-batch",
    "printed-without-candidate",
    "printed-email-conflict",
  ].includes(scenario)
) {
  const total =
    scenario === "large-roster"
      ? 5000
      : scenario === "printed-email-conflict"
        ? 2
        : 1;
  const reference = "c3000000-0000-4000-8000-000000000004";
  for (let index = 0; index < total; index++)
    tables.project_signups.push({
      id: `signup-${index}`,
      project_id: projectId,
      schedule_id: "oneTime",
      status: "approved",
      user_id: `user-${index}`,
      anonymous_id: null,
      created_at: "2026-09-20T00:00:00Z",
      profiles: {
        full_name: `Volunteer ${index}`,
        email: `person-${index}@example.test`,
        phone: null,
      },
    });
  const target = tables.project_signups.at(-1)!;
  tables.project_attendance_print_sheets.push({
    id: reference,
    project_id: projectId,
    schedule_id: "oneTime",
  });
  tables.project_attendance_print_rows.push({
    sheet_id: reference,
    project_id: projectId,
    row_reference: "0123456789ab",
    signup_id: target.id,
    row_kind: "signup",
    row_number: 5000,
  });
  const printed = {
    ...row(),
    sheetReference: reference,
    rowReference: "0123456789ab",
  };
  // The handwriting deliberately disagrees with the exact stored roster mapping.
  printed.name = field("Unreadable Fictional Name");
  printed.email = field(
    scenario === "printed-email-conflict" ? "person-0@example.test" : null,
  );
  if (scenario === "printed-batch") {
    for (let index = 0; index < 5; index++)
      photo(index + 1, extraction(Array.from({ length: 60 }, () => printed)));
  } else {
    control.omitPrintedCandidate = scenario === "printed-without-candidate";
    photo(1, extraction([printed]));
    if (scenario === "large-roster") {
      photo(
        2,
        extraction([
          {
            ...row(),
            name: field("Volunteer 4998"),
            email: field("person-4998@example.test"),
          },
        ]),
      );
      tables.anonymous_signups = Array.from({ length: 1501 }, (_, index) => ({
        id: `anon-${index}`,
        project_id: projectId,
        name: `Guest ${index}`,
        email: `guest-${index}@example.test`,
        phone_number: null,
      }));
      photo(
        3,
        extraction([
          {
            ...row(),
            name: field("Guest 1500"),
            email: field("guest-1500@example.test"),
          },
        ]),
      );
    }
  }
  assert.equal((await scan()).status, 200);
  const first = tables.project_paper_scan_rows[0];
  if (scenario === "printed-email-conflict") {
    assert.equal(first.match_signup_id, "signup-0");
    assert.equal(first.match_user_id, "user-0");
    assert.deepEqual(first.match_reasons, [
      "exact_email",
      "printed_contact_conflict",
    ]);
    assert.equal(first.decision, "pending");
  } else {
    assert.equal(first.match_signup_id, target.id);
    assert.equal(first.match_user_id, target.user_id);
  }
  assert.equal(first.match_score, 1);
  assert.equal(first.identity_confirmed, false);
  assert.equal(
    control.authCalls,
    3,
    "Authorize initially, before staging, and before settlement, not per row",
  );
  assert.equal(
    reads.filter((read) => read.table === "projects").length,
    2,
    "Re-read project management policy before staging and settlement",
  );
  assert.equal(
    reads.filter((read) => read.table === "project_attendance_print_sheets")
      .length,
    1,
  );
  assert.equal(
    reads.filter((read) => read.table === "project_attendance_print_rows")
      .length,
    1,
  );
  if (scenario === "large-roster") {
    assert.equal(
      tables.project_paper_scan_rows[1].match_signup_id,
      "signup-4998",
    );
    assert.equal(
      tables.project_paper_scan_rows[2].match_anonymous_id,
      "anon-1500",
    );
    assert.equal(
      reads.filter((read) => read.table === "project_signups").length,
      7,
      "Six candidate pages and one exact signup lookup",
    );
    assert.equal(
      reads.filter((read) => read.table === "anonymous_signups").length,
      2,
    );
  } else {
    assert.equal(
      reads.filter((read) => read.table === "project_signups").length,
      2,
    );
    if (scenario === "printed-batch")
      assert.equal(tables.project_paper_scan_rows.length, 300);
  }
  assert.ok(
    writes.every((write) =>
      ["project_paper_scan_batches", "project_paper_scan_rows"].includes(
        write.table,
      ),
    ),
  );
} else if (scenario === "unreadable") {
  const image = photo(1, extraction([], false));
  const originalImages = structuredClone(tables.project_paper_scan_images);
  const response = await scan();
  assert.equal(response.status, 422);
  assert.match((await response.json()).error, /readable attendance rows/i);
  assert.equal(batch.status, "failed");
  assert.equal(batch.extraction_claim_id, null);
  assert.equal(tables.project_paper_scan_rows.length, 0);
  assert.deepEqual(
    modelCalls,
    [{ model: QUALITY, path: image.object_path }],
    "A doubtful read is flagged for review, not sent to a second model",
  );
  assert.deepEqual(batch.models_used, [QUALITY]);
  assert.deepEqual(tables.project_paper_scan_images, originalImages);
  assertNoCredit();
  outputs.set(image.object_path, extraction([row()]));
  assert.equal(
    (await scan()).status,
    200,
    "Failed scan can be retried without reupload",
  );
  assert.equal(batch.status, "review");
  assert.equal(tables.project_paper_scan_rows.length, 1);
  assert.equal(tables.project_paper_scan_rows[0].image_id, image.id);
  assertNoCredit();
} else if (scenario === "blank-sheet") {
  photo(1, extraction([]));
  const response = await scan();
  assert.equal(response.status, 422);
  assert.match((await response.json()).error, /No readable attendance rows/);
  assert.equal(batch.status, "failed");
  assert.equal(batch.extraction_error, "no_readable_attendance_rows");
  assert.equal(tables.project_paper_scan_images.length, 1);
  assert.equal(tables.project_paper_scan_rows.length, 0);
  assertNoCredit();
} else if (scenario === "repeated-visits") {
  const original = row();
  original.intervals = [
    { timeIn: field("09:15 AM"), timeOut: field("10:05 AM") },
    { timeIn: field("10:30 AM"), timeOut: field("11:45 AM") },
    // No AM or PM: only the morning reading is near a 9:00 to 12:00 session.
    { timeIn: field("11:50"), timeOut: field(null) },
    // Neither 6:00 nor 18:00 is plausible, and "later" is not a time.
    { timeIn: field("6"), timeOut: field("later") },
  ];
  photo(1, extraction([original]));
  assert.equal((await scan()).status, 200);
  const staged = tables.project_paper_scan_rows[0];
  assert.deepEqual(stored(staged).transcribed, original);
  assert.deepEqual(staged.attendance_intervals, [
    {
      checkIn: "2026-09-20T16:15:00.000Z",
      checkOut: "2026-09-20T17:05:00.000Z",
    },
    {
      checkIn: "2026-09-20T17:30:00.000Z",
      checkOut: "2026-09-20T18:45:00.000Z",
    },
    { checkIn: "2026-09-20T18:50:00.000Z", checkOut: null },
    { checkIn: null, checkOut: null },
  ]);
  assert.deepEqual(stored(staged).reviewHints, {
    photoNumber: 2,
    pageNumber: null,
    printedRowNumber: null,
    printedRoster: false,
    meridiemAssumed: true,
    otherSession: false,
  });
  assert.equal(staged.check_in_time, "2026-09-20T16:15:00.000Z");
  assert.equal(staged.check_out_time, null);
  assertNoCredit();
} else if (scenario === "provider-failure") {
  const image = photo(1, new Error("Fictional provider failure"));
  assert.equal((await scan()).status, 422);
  assert.deepEqual(
    modelCalls,
    [
      { model: QUALITY, path: image.object_path },
      { model: FAST, path: image.object_path },
    ],
    "The backup reader is tried once after the primary reader fails",
  );
  assert.deepEqual(batch.models_used, [QUALITY, FAST]);
  assert.equal(batch.status, "failed");
  assert.equal(batch.extraction_error, "no_images_extracted");
  assert.equal(tables.project_paper_scan_images.length, 1);
  assert.equal(tables.project_paper_scan_rows.length, 0);
  assertNoCredit();
} else if (scenario === "duplicate") {
  const original = row();
  photo(1, extraction([original]));
  photo(2, extraction([original]));
  assert.equal((await scan()).status, 200);
  assert.equal(
    tables.project_paper_scan_rows.length,
    2,
    "Keep both sources for explicit review",
  );
  assert.equal(tables.project_paper_scan_rows[1].decision, "pending");
  assert.equal(
    tables.project_paper_scan_rows[1].outcome_detail,
    "duplicate_of_row_1",
  );
  const saved = structuredClone(tables.project_paper_scan_rows);
  const calls = aiCalls.length;
  assert.equal(
    (await scan()).status,
    409,
    "Reused extracted batch must not stage duplicates",
  );
  assert.deepEqual(tables.project_paper_scan_rows, saved);
  assert.equal(aiCalls.length, calls);
  assertNoCredit();
} else if (scenario === "extraction-lease") {
  photo(1, extraction([row()]));
  batch.status = "extracting";
  batch.updated_at = new Date().toISOString();
  tables.project_paper_scan_rows.push({ batch_id: batchId, partial: true });
  assert.equal((await scan()).status, 409);
  assert.equal(aiCalls.length, 0);
  assert.equal(writes.length, 0);
  assert.equal(tables.project_paper_scan_rows.length, 1);
  batch.updated_at = new Date(Date.now() - 11 * 60 * 1000).toISOString();
  assert.equal((await scan()).status, 200);
  assert.equal(tables.project_paper_scan_rows.length, 1);
  assert.equal(tables.project_paper_scan_rows[0].partial, undefined);
  assert.equal(batch.status, "review");
  assertNoCredit();
} else if (scenario === "partial-retry") {
  photo(1, extraction([row()]));
  control.failReviewSettlement = true;
  assert.equal((await scan()).status, 500);
  assert.equal(batch.status, "failed");
  assert.equal(
    tables.project_paper_scan_rows.length,
    1,
    "Staging completed before settlement failed",
  );
  assert.equal((await scan()).status, 200);
  assert.equal(batch.status, "review");
  assert.equal(
    tables.project_paper_scan_rows.length,
    1,
    "Retry replaces partial staging instead of appending",
  );
  assert.equal(
    writes.filter((write) => write.operation === "delete").length,
    2,
  );
  assertNoCredit();
} else if (scenario === "separate-pages") {
  const incoming = row("09:17", null);
  const outgoing = row(null, "11:42 AM");
  const first = photo(1, extraction([incoming]));
  const second = photo(2, extraction([outgoing]));
  assert.equal((await scan()).status, 200);
  const [inRow, outRow] = tables.project_paper_scan_rows;
  assert.deepEqual(stored(inRow).transcribed, incoming);
  assert.deepEqual(stored(outRow).transcribed, outgoing);
  assert.equal(stored(inRow).reviewHints?.photoNumber, 2);
  assert.equal(stored(outRow).reviewHints?.photoNumber, 3);
  assert.equal(stored(inRow).reviewHints?.meridiemAssumed, false);
  assert.equal(inRow.image_id, first.id);
  assert.equal(outRow.image_id, second.id);
  assert.deepEqual(downloads, [first.object_path, second.object_path]);
  assert.deepEqual(inRow.attendance_intervals, [
    { checkIn: "2026-09-20T16:17:00.000Z", checkOut: null },
  ]);
  assert.deepEqual(outRow.attendance_intervals, [
    { checkIn: null, checkOut: "2026-09-20T18:42:00.000Z" },
  ]);
  assert.equal(outRow.outcome_detail, "duplicate_of_row_1");
  assert.equal(outRow.decision, "pending");
  assertNoCredit();
} else if (scenario === "partial-photo") {
  const first = photo(1, extraction([row()]));
  const second = photo(2, extraction([], false));
  missingPhotos.add(second.object_path);
  const response = await scan();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).warnings, ["image_2_unreadable"]);
  assert.equal(batch.extraction_error, "image_2_unreadable");
  assert.equal(batch.status, "review");
  assert.equal(tables.project_paper_scan_rows.length, 1);
  assert.equal(tables.project_paper_scan_rows[0].image_id, first.id);
  assert.equal(tables.project_paper_scan_images.length, 2);
  assertNoCredit();
} else {
  throw new Error(`Unknown scenario: ${scenario}`);
}
