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
  hasButton,
  hasText,
  labelled,
  lines,
  noTimeOut,
  remount,
  render,
  review,
  row,
  rowPatches,
  server,
  sessionEnd,
  text,
  toasts,
  walkIn,
  type Element,
} from "./ReviewTable.behavior.setup.fixture";

const scenario = process.argv[2];
if (scenario === "triage") {
  // Two pending lines, both with readable visits. No identity is preselected.
  server.rows = [
    row({
      ...walkIn,
      decision: "pending",
      outcomeDetail: "ambiguous_name_match",
    }),
    row({ ...walkIn, decision: "pending" }),
  ];
  await render();
  assert.ok(hasText("Which signup belongs to Fictional Volunteer 1?"));
  assert.ok(hasText("2 people to check"));
  assert.ok(hasText("View photo"));
  assert.equal(hasButton("Save attendance for 0 people"), false);
  assert.equal(button("Confirm person and times").disabled, true);
  const choose = async (value: string) => {
    const select = find(
      (entry) => entry.type === "select" && entry.props.value === "",
    );
    assert.ok(select);
    await act(select.props.onChange, { target: { value } });
  };
  await choose("signup-renamed");
  await act(button("Confirm person and times").onClick);
  assert.deepEqual(rowPatches[0], {
    rowId: "row-1",
    decision: "include",
    reviewAcknowledged: true,
    identityConfirmed: true,
    matchSignupId: "signup-renamed",
    expectedRevision: 0,
  });
  assert.ok(hasText("Did Fictional Volunteer 2 sign up or walk in?"));
  await choose("attendance-only");
  await act(button("Include without hours").onClick);
  assert.equal(rowPatches[1].matchSignupId, null);
  assert.equal(commits.length, 0);
  assert.ok(hasText("1 person attendance only (no hours)"));
  assert.ok(hasText("2h 25m in volunteer hours"));
  review.rosterOnlyRowIds.add(server.rows[1].id);
  await act(button("Save attendance for 2 people").onClick);
  assert.equal(committed[0].rosterOnly, 1);
} else if (scenario === "contact-conflict") {
  server.rows = [
    row({
      email: "other-person@example.test",
      matchReasons: ["printed_contact_conflict", "exact_email"],
      decision: "pending",
    }),
  ];
  await render();
  const choice = find(
    (entry) => entry.type === "select" && entry.props.value === "",
  );
  assert.ok(choice);
  assert.equal(
    all().some(
      (entry) => entry.type === "option" && entry.props.value === "email",
    ),
    false,
  );
  await act(choice.props.onChange, { target: { value: "attendance-only" } });
  await act(button("Include without hours").onClick);
  assert.deepEqual(rowPatches[0], {
    rowId: "row-1",
    expectedRevision: 0,
    decision: "include",
    matchSignupId: null,
    email: null,
    identityConfirmed: true,
    reviewAcknowledged: true,
  });
} else if (scenario === "refresh-failed" || scenario === "refused") {
  server.rows = [row()];
  await render();
  review.reloadUnavailable = scenario === "refresh-failed";
  review.bulkError = scenario === "refused" ? "Batch closed." : null;
  await act(button("Save attendance for 1 person").onClick);
  assert.equal(commits.length, 0);
  assert.equal(toasts.at(-1)?.[0], "error");
  assert.equal(button("Refresh").disabled, false);
  review.reloadUnavailable = false;
  review.bulkError = null;
  await act(button("Refresh").onClick);
  await act(button("Save attendance for 1 person").onClick);
  assert.equal(committed.length, 1);
} else if (scenario === "confirm-clean") {
  server.rows = [
    row(),
    row(confirmed),
    row({ ...walkIn, decision: "pending" }),
    row({
      fieldConfidence: { name: 1, email: 1, phone: 1, timeIn: 0.4, timeOut: 1 },
    }),
    row({
      hints: null,
      matchScore: 0.94,
      matchReasons: ["swapped_name", "email_local_similarity"],
    }),
    row({ reviewRevision: 3 }),
    row({ outcome: "roster_only" }),
    row({ decision: "exclude" }),
  ];
  await render();
  assert.equal(commits.length + bulkCalls.length, 0);
  await act(button("Save attendance for 2 people").onClick);
  assert.deepEqual(bulkCalls, [
    [{ rowId: "row-1", expectedRevision: 0, confirm: true }],
  ]);
  assert.deepEqual(commits[0].rowIds, ["row-1", "row-2"]);
  assert.equal(commits[0].allowOverCapacity, false);
  assert.ok(hasText("4 people to check"));
  assert.equal(committed.length, 0);
  assert.equal(discardDisabled(), true);
} else if (scenario === "confirm-trim") {
  server.rows = [
    row({
      attendanceIntervals: [
        { checkIn: "2020-09-18T08:00:00Z", checkOut: sessionEnd },
      ],
    }),
    row(),
  ];
  await render();
  assert.ok(hasText("time outside the session count?"));
  assert.ok(hasButton("Save attendance for 1 person"));
  await act(button("Count only time within the session").onClick);
  assert.deepEqual(rowPatches[0].attendanceIntervals, [
    { checkIn: "2020-09-18T09:00:00.000Z", checkOut: sessionEnd },
  ]);
  assert.equal(commits.length, 0);
  assert.ok(hasButton("Save attendance for 2 people"));
} else if (scenario === "bulk-chunks" || scenario === "interrupted-bulk") {
  server.rows = Array.from({ length: 65 }, () => row());
  if (scenario === "bulk-chunks") review.bulkConflicts.add(server.rows[34].id);
  else review.throwOnChunk = 2;
  await render();
  await act(button("Save attendance for 65 people").onClick);
  assert.deepEqual(
    bulkCalls.map((chunk) => chunk.length),
    scenario === "bulk-chunks" ? [30, 30, 5] : [30, 30],
  );
  assert.equal(commits.length, 0);
  assert.equal(toasts.at(-1)?.[0], "warning");
  assert.equal(
    server.rows.filter((row) => row.reviewAcknowledged).length,
    scenario === "bulk-chunks" ? 64 : 30,
  );
  review.bulkConflicts.clear();
  review.throwOnChunk = 0;
  await act(button("Save attendance for 65 people").onClick);
  assert.equal(committed[0].updated, 65);
} else if (scenario === "stale" || scenario === "retry") {
  server.rows = [row()];
  review.changeAfterBulk = scenario === "stale";
  review.uncertainCommit = scenario === "retry";
  await render();
  await act(button("Save attendance for 1 person").onClick);
  if (scenario === "stale") {
    assert.equal(commits.length, 0);
    assert.ok(toasts.at(-1)?.[1].includes("Attendance changed"));
  } else {
    review.uncertainCommit = false;
    await act(button("Recover save").onClick);
    assert.equal(commits.length, 2);
    assert.equal(bulkCalls.length, 1);
    assert.equal(commits[0].idempotencyKey, commits[1].idempotencyKey);
    assert.equal(committed.length, 1);
  }
} else if (
  ["lost-full", "lost-partial", "lost-and-edited"].includes(scenario)
) {
  const partial = scenario === "lost-partial";
  const edited = scenario === "lost-and-edited";
  server.rows = partial ? [row(), row(walkIn)] : [row()];
  review.loseResponseAfterCommit = !edited;
  review.uncertainCommit = edited;
  await render();
  await act(button("Save attendance for 1 person").onClick);
  if (edited) server.rows[0].reviewRevision++;
  else assert.equal(server.rows[0].savedAttendance, true);
  remount();
  await render();
  await act(button("Recover save").onClick);
  assert.equal(hasButton("Recover save"), false);
  assert.equal(bulkCalls.length, 1);
  if (edited) {
    assert.equal(commits.length, 1);
    assert.match(toasts.at(-1)?.[1] ?? "", /changed/);
  } else {
    assert.deepEqual(commits[0], commits[1]);
    assert.equal(review.receiptReads, 1);
    assert.equal(committed.length, partial ? 0 : 1);
    if (partial) assert.ok(hasText("saved in this step."));
  }
} else if (scenario === "visit-correction") {
  server.rows = [
    row({
      ...walkIn,
      ...noTimeOut,
      fieldConfidence: {
        name: 1,
        email: 0,
        phone: 0,
        timeIn: 0.5,
        timeOut: null,
      },
    }),
  ];
  await render();
  assert.ok(button("Confirm times").disabled);
  const departure = find(
    (entry) =>
      entry.type === "input" &&
      entry.props.type === "datetime-local" &&
      entry.props.value === "",
  );
  await act(departure?.props.onChange, {
    target: { value: "2020-09-18T11:30" },
  });
  assert.equal(button("Confirm times").disabled, false);
  await act(button("Confirm times").onClick);
  assert.equal(rowPatches[0].reviewAcknowledged, true);
  assert.equal(rowPatches[0].identityConfirmed, false);
  assert.ok(hasText("Did Fictional Volunteer 1 sign up or walk in?"));
  assert.equal(button("Confirm person and times").disabled, true);
  assert.equal(commits.length, 0);
} else if (scenario === "departure") {
  server.rows = [row(noTimeOut), row({ ...walkIn, ...noTimeOut })];
  await render();
  assert.ok(hasText("When did Fictional Volunteer 1 leave?"));
  const useEnd = () =>
    find((entry) => text(entry).startsWith("Use session end ("));
  await act(useEnd()?.props.onClick);
  assert.equal(rowPatches[0].identityConfirmed, true);
  assert.equal(rowPatches[0].reviewAcknowledged, true);
  assert.equal(rowPatches[0].checkOutTime, sessionEnd);
  await act(useEnd()?.props.onClick);
  assert.equal(rowPatches[1].identityConfirmed, undefined);
  assert.equal(server.rows[1].identityConfirmed, false);
  assert.equal(commits.length, 0);
  assert.ok(hasButton("Save attendance for 1 person"));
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
    expectedRevision: 0,
    attendanceIntervals: [
      { checkIn: "2020-09-18T09:05:00.000Z", checkOut: sessionEnd },
    ],
  });
  // The written time in is kept; filling a time is not a confirmation.
  assert.deepEqual(bulkCalls, [[filled(first.id), filled(third.id)]]);
  assert.deepEqual(toasts, [["success", `2 times out set to ${endLabel}.`]]);
  assert.equal(dialog("FillTimeOutDialog").open, false);
  assert.equal(hasText("did not write a time out"), false);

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
  assert.equal(server.rows[0].checkOutTime, sessionEnd);
  assert.equal(server.rows[1].checkOutTime, null);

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
    { rowId: draft.id, decision: "exclude", expectedRevision: 0 },
  ]);
  assert.deepEqual(lines()[0].labels, ["Restore Row 1"]);
  assert.equal(lines()[0].bucket, "skipped");
  await act(labelled("Restore Row 1")!.onClick);
  assert.deepEqual(rowPatches[1], {
    rowId: draft.id,
    decision: "include",
    expectedRevision: 1,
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
  await act(button("Save attendance for 2 people").onClick);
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
  // The failed line stays editable and can be skipped.
  assert.deepEqual(
    lines().map((line) => line.bucket),
    ["attention", "saved"],
  );
  // The guidance stays on the line itself, so it survives a reload.
  assert.ok(
    String(lines()[0].text).includes(
      "Could not be saved. This volunteer has a historical award that is not linked to this signup. Contact support to link the existing award",
    ),
  );
  assert.equal(labelled("Review #11, Fictional Volunteer 1")!.disabled, false);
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
  assert.equal(hasButton("Save attendance for 1 person"), false);
  assert.equal(discardDisabled(), true);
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
  const capacity = find((entry) => entry.props.id === "allow-over-capacity");
  assert.ok(capacity, "Reviewed walk-ins offer the capacity override");
  assert.equal(capacity.props.checked, false);
  await act(capacity.props.onCheckedChange, true);
  await act(button("Save attendance for 2 people").onClick);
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
  await act(button("Save attendance for 2 people").onClick);
  assert.equal(commits.length, 1);
  assert.equal(committed.length, 1, "Saving every line finishes the review");
  assert.equal(committed[0].rosterOnly, 1);
  assert.equal(committed[0].updated, 1);
} else {
  throw new Error(`Unknown scenario: ${scenario}`);
}
