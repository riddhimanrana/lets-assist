// The child process isolates hook state and Server Action mocks from other tests.
import assert from "node:assert/strict";
import type { PaperScanRowView } from "./PaperSignupsClient";
import {
  act,
  all,
  bulkCalls,
  button,
  commits,
  committed,
  confirmed,
  dialog,
  discardDisabled,
  endLabel,
  find,
  footer,
  hasButton,
  hasText,
  labelled,
  lines,
  noTimeOut,
  pressTab,
  remount,
  render,
  review,
  row,
  rowPatches,
  server,
  sessionEnd,
  sessionLabel,
  stats,
  tabs,
  text,
  toasts,
  walkIn,
  type Element,
} from "./ReviewTable.behavior.setup.fixture";

const scenario = process.argv[2];
if (scenario === "triage") {
  server.rows = [
    row(),
    row({ ...walkIn, email: "walk-in@example.test" }),
    row(confirmed),
    row({ outcome: "signup_created", savedAttendance: true }),
    row({ decision: "exclude" }),
    row({
      matchSignupId: "signup-renamed",
      matchScore: 0.72,
      matchReasons: ["name_similarity"],
      hints: null,
    }),
  ];
  await render();
  assert.equal(review.reviewLoads, 1, "The durable review is loaded on mount");
  assert.deepEqual(stats(), {
    "Lines read": 5,
    "Look right": 1,
    "Need a look": 2,
    Confirmed: 1,
    Saved: 1,
  });
  // The list opens on the lines that need judgement.
  assert.deepEqual(tabs(), {
    "Needs a look": [2, true],
    "Looks right": [1, false],
    Confirmed: [1, false],
    Saved: [1, false],
    Skipped: [1, false],
    All: [6, false],
  });
  assert.deepEqual(
    lines().map((line) => [line.bucket, line.labels]),
    [
      ["attention", ["Skip Row 2", "Review Row 2, Fictional Volunteer 2"]],
      ["attention", ["Skip Row 6", "Review Row 6, Fictional Volunteer 6"]],
    ],
  );
  assert.ok(lines()[0].text.includes("Walk-in · walk-in@example.test"));
  assert.ok(
    lines()[0].text.includes(
      "Not on the signup list. Check the name and email before adding them.",
    ),
  );
  // A fuzzy match names the signup it would be saved under.
  assert.ok(lines()[1].text.includes("Signed up as Registered Name"));
  assert.equal(
    footer(),
    "1 line confirmed and ready to save. 2 lines still need a look and can be saved later.",
  );
  assert.equal(button("Confirm 1 line that looks right").disabled, false);
  assert.equal(button("Save 1 confirmed line").disabled, false);

  await pressTab("Looks right");
  assert.deepEqual(tabs()["Looks right"], [1, true]);
  // A scanned line is found by its printed number and its photo.
  assert.deepEqual(
    lines().map((line) => line.labels),
    [["Review #11, Fictional Volunteer 1"]],
  );
  assert.ok(lines()[0].text.includes("On the printed list"));
  assert.ok(lines()[0].text.includes("Photo 1"));
  assert.ok(hasText("2h 25m"));
  await pressTab("All");
  assert.deepEqual(
    lines().map((line) => line.bucket),
    ["clean", "attention", "confirmed", "saved", "skipped", "attention"],
  );
  assert.equal(rowPatches.length + bulkCalls.length + commits.length, 0);
} else if (scenario === "confirm-clean") {
  server.rows = [
    row(),
    row({
      checkInTime: "2020-09-18T08:40:00.000Z",
      attendanceIntervals: [
        {
          checkIn: "2020-09-18T08:40:00.000Z",
          checkOut: "2020-09-18T11:30:00.000Z",
        },
      ],
    }),
    row({
      hints: {
        photoNumber: 1,
        pageNumber: 1,
        printedRowNumber: 13,
        printedRoster: true,
        meridiemAssumed: true,
        otherSession: false,
      },
    }),
    row({ ...walkIn, email: null }),
    row({
      fieldConfidence: { name: 1, email: 1, phone: 1, timeIn: 1, timeOut: 0 },
    }),
  ];
  const [inside, early, assumed, visitor, unclearTime] = server.rows;
  await render();
  assert.deepEqual(tabs()["Looks right"], [3, false]);
  assert.equal(hasButton("Save 0 confirmed lines"), false);
  assert.equal(dialog("ConfirmCleanDialog").open, false);

  // Nothing is confirmed until the organizer says so in the dialog.
  await act(button("Confirm 3 lines that look right").onClick);
  assert.deepEqual(bulkCalls, []);
  const confirm = dialog("ConfirmCleanDialog");
  assert.equal(confirm.open, true);
  assert.equal(confirm.count, 3);
  assert.equal(confirm.outsideCount, 1);
  assert.equal(confirm.assumedCount, 1);
  assert.equal(confirm.sessionLabel, sessionLabel);
  assert.match(sessionLabel, /^9:00\sAM to 12:00\sPM$/u);
  assert.ok(hasText("Count the written times"));
  assert.ok(hasText("Count only the scheduled time"));
  assert.ok(hasText("Reason"));
  assert.ok(hasText("1 line had no AM or PM written."));

  await act(button("Confirm 3 lines").onClick);
  assert.deepEqual(bulkCalls, [
    [
      { rowId: inside.id, expectedRevision: 4, confirm: true },
      {
        rowId: early.id,
        expectedRevision: 4,
        confirm: true,
        timeExceptionReason: "Arrived early or stayed late",
      },
      { rowId: assumed.id, expectedRevision: 4, confirm: true },
    ],
  ]);
  assert.deepEqual(toasts, [
    ["success", "3 lines confirmed. Save them when you are ready."],
  ]);
  assert.equal(dialog("ConfirmCleanDialog").open, false);
  assert.deepEqual(stats(), {
    "Lines read": 5,
    "Look right": 0,
    "Need a look": 2,
    Confirmed: 3,
    Saved: 0,
  });
  // The lines that still need judgement come back into view.
  assert.deepEqual(tabs()["Needs a look"], [2, true]);
  assert.equal(commits.length, 0, "Confirming is not saving");

  await act(button("Save 3 confirmed lines").onClick);
  assert.equal(commits.length, 1);
  assert.deepEqual(commits[0].rowIds, [inside.id, early.id, assumed.id]);
  assert.equal(commits[0].allowOverCapacity, false);
  assert.match(commits[0].idempotencyKey, /\S/);
  assert.deepEqual(tabs().Saved, [3, true]);
  assert.ok(hasText("3 attendance records saved"));
  assert.ok(hasText("Queued does not mean delivered."));
  assert.deepEqual(
    committed,
    [],
    "The review stays open while a line still needs a look",
  );
  assert.equal(
    server.rows.find((entry) => entry.id === visitor.id)!.outcome,
    "pending",
  );
  assert.equal(discardDisabled(), true, "Saved attendance cannot be discarded");
  assert.equal(
    server.rows.find((entry) => entry.id === unclearTime.id)!.outcome,
    "pending",
  );
} else if (scenario === "confirm-trim") {
  // Arrived 20 minutes early and left 30 minutes late; one person was only
  // there after the session ended and cannot be trimmed into it.
  server.rows = [
    row({
      checkInTime: "2020-09-18T08:40:00.000Z",
      checkOutTime: "2020-09-18T12:30:00.000Z",
      attendanceIntervals: [
        {
          checkIn: "2020-09-18T08:40:00.000Z",
          checkOut: "2020-09-18T12:30:00.000Z",
        },
      ],
    }),
    row({
      checkInTime: "2020-09-18T12:10:00.000Z",
      checkOutTime: "2020-09-18T13:00:00.000Z",
      attendanceIntervals: [
        {
          checkIn: "2020-09-18T12:10:00.000Z",
          checkOut: "2020-09-18T13:00:00.000Z",
        },
      ],
    }),
    row(),
  ];
  const [long, after, inside] = server.rows;
  await render();
  await act(button("Confirm 3 lines that look right").onClick);
  const choice = find(
    (entry) => entry.props["aria-label"] === "Time outside the session",
  );
  assert.ok(choice, "The dialog offers a choice for time outside the session");
  await act(choice.props.onValueChange, "trim");
  assert.equal(hasText("Reason"), false, "Trimming needs no reason");
  await act(button("Confirm 3 lines").onClick);
  assert.deepEqual(bulkCalls, [
    [
      {
        rowId: long.id,
        expectedRevision: 4,
        confirm: true,
        attendanceIntervals: [
          {
            checkIn: "2020-09-18T09:00:00.000Z",
            checkOut: sessionEnd,
          },
        ],
      },
      { rowId: inside.id, expectedRevision: 4, confirm: true },
    ],
  ]);
  assert.deepEqual(toasts, [
    [
      "success",
      "2 lines confirmed. Save them when you are ready. 1 line had no time inside the session and still needs a look.",
    ],
  ]);
  assert.equal(
    server.rows.find((entry) => entry.id === after.id)!.reviewAcknowledged,
    false,
  );
} else if (scenario === "bulk-chunks") {
  server.rows = Array.from({ length: 65 }, () => row());
  review.bulkConflicts = new Set([server.rows[31].id, server.rows[64].id]);
  await render();
  await act(button("Confirm 65 lines that look right").onClick);
  await act(button("Confirm 65 lines").onClick);
  // Lines are sent a few at a time so progress stays visible.
  assert.deepEqual(
    bulkCalls.map((updates) => updates.length),
    [30, 30, 5],
  );
  assert.deepEqual(
    bulkCalls.flat().map((update) => update.rowId),
    server.rows.map((entry) => entry.id),
  );
  assert.ok(
    bulkCalls.flat().every((update) => !("timeExceptionReason" in update)),
  );
  assert.deepEqual(toasts, [
    ["warning", "63 of 65 lines confirmed. Review the remaining lines."],
  ]);
  assert.deepEqual(tabs().All, [65, true]);
  assert.equal(lines().filter((line) => line.bucket === "clean").length, 2);
  assert.equal(stats().Confirmed, 63);
  assert.equal(
    stats()["Look right"],
    2,
    "Conflicting lines are never confirmed",
  );

  // A refused request stops the run instead of pressing on.
  bulkCalls.length = toasts.length = 0;
  review.bulkConflicts = new Set();
  review.bulkError = "This batch is no longer in review.";
  await act(button("Confirm 2 lines that look right").onClick);
  await act(button("Confirm 2 lines").onClick);
  assert.equal(bulkCalls.length, 1);
  assert.deepEqual(toasts, [["error", "This batch is no longer in review."]]);
  assert.equal(stats().Confirmed, 63);
  assert.equal(button("Confirm 2 lines that look right").disabled, false);
} else if (scenario === "interrupted-bulk") {
  server.rows = Array.from({ length: 32 }, () => row());
  await render();
  review.throwOnChunk = 2;
  await act(button("Confirm 32 lines that look right").onClick);
  await act(button("Confirm 32 lines").onClick);
  assert.deepEqual(toasts.at(-1), [
    "warning",
    "30 of 32 lines confirmed. The request was interrupted. Check the remaining lines before trying again.",
  ]);
  assert.deepEqual(tabs().All, [32, true]);
  assert.equal(stats().Confirmed, 30);
  review.reloadUnavailable = true;
  await act(button("Confirm 2 lines that look right").onClick);
  await act(button("Confirm 2 lines").onClick);
  assert.deepEqual(toasts.at(-1), [
    "warning",
    "2 of 2 lines confirmed. Refresh to see the latest attendance.",
  ]);
  assert.equal(button("Refresh").disabled, false);
} else if (scenario === "fill-time-out") {
  server.rows = [row(noTimeOut), row(), row({ ...walkIn, ...noTimeOut })];
  const [first, , third] = server.rows;
  await render();
  assert.ok(hasText("2 people did not write a time out"));
  assert.ok(hasText("No time out was written."));
  await act(button(`Set 2 missing times out to ${endLabel}`).onClick);
  assert.deepEqual(bulkCalls, []);
  const fill = dialog("FillTimeOutDialog");
  assert.equal(fill.open, true);
  assert.equal(fill.count, 2);
  assert.equal(fill.endLabel, endLabel);

  await act(button(`Set to ${endLabel}`).onClick);
  const filled = (rowId: string) => ({
    rowId,
    expectedRevision: 4,
    attendanceIntervals: [
      { checkIn: "2020-09-18T09:05:00.000Z", checkOut: sessionEnd },
    ],
  });
  // The written time in is kept; filling a time is not a confirmation.
  assert.deepEqual(bulkCalls, [[filled(first.id), filled(third.id)]]);
  assert.deepEqual(toasts, [["success", `2 times out set to ${endLabel}.`]]);
  assert.equal(dialog("FillTimeOutDialog").open, false);
  assert.equal(hasText("did not write a time out"), false);
  assert.equal(stats().Confirmed, 0);
  assert.equal(stats()["Look right"], 2);
  assert.equal(stats()["Need a look"], 1);

  server.rows = [row(noTimeOut), row(noTimeOut)];
  review.bulkConflicts = new Set([server.rows[1].id]);
  remount();
  await render();
  await act(button(`Set 2 missing times out to ${endLabel}`).onClick);
  await act(button(`Set to ${endLabel}`).onClick);
  assert.deepEqual(toasts.at(-1), [
    "warning",
    `1 of 2 times out set to ${endLabel}. Review the remaining lines.`,
  ]);
  assert.deepEqual(tabs().All, [2, true]);
  assert.equal(server.rows[0].checkOutTime, sessionEnd);
  assert.equal(server.rows[1].checkOutTime, null);
  assert.equal(stats().Confirmed, 0);

  // Without a known session there is no end time to offer.
  server.rows = [row(noTimeOut)];
  review.sessionWindow = null;
  remount();
  await render();
  assert.equal(hasText("did not write a time out"), false);
  assert.ok(hasText("No time out was written."));
} else if (scenario === "skip") {
  server.rows = [
    row({ ...walkIn, email: "walk-in@example.test" }),
    row({ ...walkIn, savedAttendance: true }),
    row({ outcome: "roster_only", hints: null, ...confirmed }),
  ];
  const [draft] = server.rows;
  await render();
  await pressTab("All");
  assert.deepEqual(
    lines().map((line) => [line.bucket, line.labels]),
    [
      ["attention", ["Skip Row 1", "Review Row 1, Fictional Volunteer 1"]],
      // Attendance that is already saved cannot be skipped away, so the
      // line offers no Skip button at all.
      ["attention", ["Review Row 2, Fictional Volunteer 2"]],
      // Saved without hours: identity review stays available, skipping does not.
      ["saved", ["Review Row 3, Fictional Volunteer 3"]],
    ],
  );
  assert.ok(hasText("Saved without hours"));
  assert.equal(
    labelled("Review Row 3, Fictional Volunteer 3")!.disabled,
    false,
  );

  assert.equal(labelled("Skip Row 2"), undefined);
  assert.deepEqual(rowPatches, []);

  await act(labelled("Skip Row 1")!.onClick);
  assert.deepEqual(rowPatches, [
    { rowId: draft.id, decision: "exclude", expectedRevision: 4 },
  ]);
  assert.deepEqual(lines()[0].labels, ["Restore Row 1"]);
  assert.equal(lines()[0].bucket, "skipped");
  assert.equal(stats()["Lines read"], 2);
  await act(labelled("Restore Row 1")!.onClick);
  assert.deepEqual(rowPatches[1], {
    rowId: draft.id,
    decision: "include",
    expectedRevision: 5,
  });
  assert.equal(lines()[0].bucket, "attention");
  assert.deepEqual(toasts, []);
} else if (scenario === "reconciled") {
  server.rows = [
    row({
      outcome: "skipped",
      outcomeDetail: "reconciled_existing_attendance",
      savedAttendance: true,
      ...confirmed,
    }),
  ];
  await render();
  await pressTab("All");
  assert.ok(hasText("Already recorded"));
  assert.deepEqual(
    lines().map((line) => [line.bucket, line.labels]),
    [["saved", []]],
    "A reconciled reference cannot reopen ordinary review",
  );
  assert.equal(discardDisabled(), true);
} else if (scenario === "failed-award") {
  server.rows = [row(confirmed), row(confirmed)];
  const [stuck] = server.rows;
  review.commitFailures = [
    {
      rowId: stuck.id,
      detail: "unlinked_platform_award_requires_reconciliation",
    },
  ];
  await render();
  await act(button("Save 2 confirmed lines").onClick);
  assert.deepEqual(
    commits[0].rowIds,
    server.rows.map((entry) => entry.id),
  );
  // The summary names the line and explains how the others can still save.
  const failure = find(
    (entry) =>
      entry.props.className === "text-destructive" &&
      text(entry).startsWith("#11: "),
  );
  assert.ok(failure, "Missing failure summary for the printed line");
  assert.ok(
    text(failure).includes("Contact support to link the existing award"),
  );
  assert.ok(text(failure).includes("Other valid rows can still be saved."));
  assert.deepEqual(committed, []);
  assert.deepEqual(tabs()["Needs a look"], [1, true]);
  // The failed line stays editable and can be skipped.
  assert.deepEqual(
    lines().map((line) => [line.bucket, line.labels]),
    [["attention", ["Skip #11", "Review #11, Fictional Volunteer 1"]]],
  );
  // The guidance stays on the line itself, so it survives a reload.
  assert.ok(
    String(lines()[0].text).includes(
      "Could not be saved. This volunteer has a historical award that is not linked to this signup. Contact support to link the existing award",
    ),
  );
  assert.equal(labelled("Review #11, Fictional Volunteer 1")!.disabled, false);
  assert.equal(stats().Saved, 1);
} else if (scenario === "combined" || scenario === "combined-saved") {
  server.rows = [
    row({ ...confirmed, savedAttendance: scenario === "combined-saved" }),
    row(),
    row({
      decision: "exclude",
      outcome: "skipped",
      outcomeDetail: "combined_into:row-1",
      savedAttendance: false,
    }),
  ];
  const [target, other, source] = server.rows;
  await render();
  await pressTab("All");
  assert.equal(discardDisabled(), scenario === "combined-saved");
  assert.ok(hasText("Combined"));
  // A combined source is neither reviewable nor restorable.
  assert.deepEqual([lines()[2].bucket, lines()[2].labels], ["skipped", []]);
  assert.equal(lines().flatMap((line) => line.labels).length, 2);
  // It is also absent from the remaining combine choices.
  assert.deepEqual(
    (dialog("ReviewCombine").rows as PaperScanRowView[]).map(
      (entry) => entry.id,
    ),
    [other.id, target.id],
  );
  assert.ok(labelled("Combine source row"));
  assert.equal(
    all().some((entry) => entry.props.value === source.id),
    false,
  );
  assert.equal(
    all().filter((entry) => entry.props.value === target.id).length,
    2,
  );
  if (scenario === "combined") {
    await act(button("Discard draft").onClick);
    assert.equal(review.discards, 1);
  }
} else if (scenario === "committed") {
  server.status = "committed";
  review.batch = { ...review.batch, status: "committed" };
  server.rows = [row({ outcome: "roster_only" }), row()];
  await render();
  assert.ok(hasText("Saved attendance review"));
  assert.equal(button("Add missed row or walk-in").disabled, true);
  assert.equal(button("Refresh").disabled, false);
  assert.equal(button("Confirm 1 line that looks right").disabled, true);
  assert.equal(discardDisabled(), true);
  await pressTab("All");
  for (const line of lines())
    for (const label of line.labels)
      assert.equal(labelled(label)!.disabled, true, `${label} is read-only`);
  await act(button("Refresh").onClick);
  assert.equal(review.reviewLoads, 2);
  assert.equal(bulkCalls.length + commits.length + rowPatches.length, 0);
} else if (scenario === "pages") {
  server.rows = [row()];
  review.batch = { ...review.batch, pagesNeedingReview: [2, 4] };
  await render();
  const warning = find(
    (entry) => entry.props.variant === "warning" && hasText("Check photos"),
  )!;
  const [title, description] = warning.props.children as Element[];
  assert.equal(text(title), "Check photos 2, 4");
  assert.ok(text(description).includes("may be missing or unclear"));
  assert.ok(
    text(description).includes(" and add any missed rows before saving."),
  );
  review.batch = { ...review.batch, pagesNeedingReview: [3] };
  await render();
  assert.ok(hasText("Check photo 3"));
  review.batch = { ...review.batch, pagesNeedingReview: [] };
  await render();
  assert.equal(hasText("Check photo"), false);
} else if (scenario === "commit-all") {
  server.rows = [
    row(confirmed),
    row({ ...walkIn, ...confirmed, email: "walk-in@example.test" }),
    row({ decision: "exclude" }),
  ];
  await render();
  // With nothing left to check, the list shows everything.
  assert.deepEqual(tabs().All, [3, true]);
  assert.equal(footer(), "2 lines confirmed and ready to save.");
  const capacity = find((entry) => entry.props.id === "allow-over-capacity");
  assert.ok(capacity, "Reviewed walk-ins offer the capacity override");
  assert.equal(capacity.props.checked, false);
  await act(capacity.props.onCheckedChange, true);
  await act(button("Save 2 confirmed lines").onClick);
  assert.equal(commits.length, 1);
  assert.equal(commits[0].allowOverCapacity, true);
  assert.deepEqual(commits[0].rowIds, ["row-1", "row-2"]);
  assert.equal(committed.length, 1, "A fully saved review is finished");
  assert.equal(committed[0].updated, 2);
  assert.deepEqual(toasts, []);
} else if (scenario === "commit-roster-only") {
  // A walk-in with no email is saved without hours. The server closes the
  // batch, so the review must finish instead of offering another save.
  server.rows = [row(confirmed), row({ ...walkIn, ...confirmed, email: null })];
  review.rosterOnlyRowIds = new Set([server.rows[1].id]);
  await render();
  await act(button("Save 2 confirmed lines").onClick);
  assert.equal(commits.length, 1);
  assert.equal(committed.length, 1, "Saving every line finishes the review");
  assert.equal(committed[0].rosterOnly, 1);
  assert.equal(committed[0].updated, 1);
} else {
  throw new Error(`Unknown scenario: ${scenario}`);
}
