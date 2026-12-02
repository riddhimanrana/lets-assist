// The child process isolates hook state and Server Action mocks from other tests.
import assert from "node:assert/strict";
import {
  attendanceSheetCode,
  sheetRowsPerPage,
  type AttendanceSheetOptions,
} from "@/lib/attendance/sheet-layout";
import {
  badge,
  changeOptions,
  errorText,
  find,
  harness,
  hasText,
  names,
  pageRule,
  panel,
  person,
  prepared,
  preparedRows,
  printButton,
  printable,
  projectId,
  remount,
  render,
  requests,
  session,
  sheetIds,
  signupRow,
  status,
  titles,
} from "./AttendanceSheetClient.behavior.setup.fixture";

const scenario = process.argv[2];
if (scenario === "retry") {
  render();
  // One session needs no choosing, and a roster with signups harness.prints names.
  assert.deepEqual(panel().selected, ["oneTime"]);
  assert.equal(panel().options.style, "roster");
  assert.deepEqual(panel().sessionCounts, { oneTime: 3 });
  assert.equal(printButton().label, "Print 1 page");
  assert.equal(printButton().disabled, false);
  assert.equal(status(), "1 page · 3 names · 10 blank lines · US Letter");
  assert.equal(badge(), "Not printed yet");
  assert.equal(prepared(), "false");
  const [preview] = printable().sheets;
  assert.equal(preview.key, "preview-oneTime");
  assert.equal(preview.code, null, "A preview has no sheet code yet");
  assert.equal(
    preview.scanUrl,
    `https://app.example.test/projects/${projectId}/paper-signups?mode=scan`,
  );
  assert.deepEqual(names(preview), [
    "Abbott, Alex",
    "Rivera, Maya",
    "Stone, Sam",
  ]);

  harness.fail = true;
  await printButton().click();
  assert.deepEqual(requests[0], {
    projectId,
    requestId: requests[0].requestId,
    scheduleIds: ["oneTime"],
    blankRows: 10,
    continuationRows: 0,
  });
  assert.match(String(requests[0].requestId), /^[0-9a-f-]{36}$/);
  assert.equal(errorText(), "Read temporarily failed");
  assert.equal(printButton().label, "Try again");
  assert.equal(prepared(), "false");
  assert.equal(
    harness.prints,
    0,
    "Nothing harness.prints until the sheets are prepared",
  );

  harness.fail = false;
  preparedRows.oneTime = [
    signupRow(1, "Maya Rivera"),
    signupRow(2, "Alex Abbott"),
    // The snapshot is what harness.prints, even if the preview roster was older.
    signupRow(3, "Late Signup"),
    {
      rowReference: "00000000000a",
      rowNumber: 4,
      rowKind: "walk_in",
      name: "",
    },
  ];
  await printButton().click();
  assert.equal(
    requests[1].requestId,
    requests[0].requestId,
    "A failed preparation is retried under the same request key",
  );
  assert.equal(errorText(), null);
  assert.equal(prepared(), "true");
  assert.equal(badge(), "Ready to print");
  assert.equal(printButton().label, "Print again");
  assert.equal(
    harness.prints,
    1,
    "One press prepares the sheets and then harness.prints them",
  );
  const [sheet] = printable().sheets;
  assert.equal(sheet.key, sheetIds.oneTime);
  assert.equal(sheet.code, attendanceSheetCode(sheetIds.oneTime));
  assert.equal(sheet.code, "A140-0000");
  assert.equal(
    sheet.scanUrl,
    `https://app.example.test/projects/${projectId}/paper-signups?sheet=${sheetIds.oneTime}`,
  );
  assert.deepEqual(names(sheet), [
    "Abbott, Alex",
    "Rivera, Maya",
    "Signup, Late",
  ]);
  assert.equal(sheet.layout.blankLines, 10);
  assert.ok(hasText("Print at 100% scale on "));
  assert.ok(
    hasText(
      " After the event, scan the QR code on any page to start reading the sheets.",
    ),
  );

  // Printing again reuses the prepared snapshot.
  await printButton().click();
  await printButton().click();
  assert.equal(harness.prints, 3);
  assert.equal(requests.length, 2);
} else if (scenario === "lost-response") {
  render();
  harness.loseResponse = true;
  await printButton().click();
  assert.equal(errorText(), "Could not prepare the sheets. Please try again.");
  assert.equal(printButton().label, "Try again");
  assert.equal(harness.prints, 0);
  assert.match(
    pageRule(),
    /^@page \{ size: letter portrait; margin: 10mm; \}$/,
  );

  // Paper size changes the layout, not who is on the sheet.
  changeOptions({ paper: "a4" });
  assert.match(pageRule(), /^@page \{ size: A4 portrait; margin: 10mm; \}$/);
  assert.equal(errorText(), "Could not prepare the sheets. Please try again.");
  harness.loseResponse = false;
  await printButton().click();
  assert.equal(
    requests[1].requestId,
    requests[0].requestId,
    "The server may have prepared the lost request, so it is not repeated",
  );
  assert.equal(prepared(), "true");
  assert.equal(harness.prints, 1);

  // Layout-only choices re-flow the prepared snapshot without a new request.
  for (const patch of [
    { density: "comfortable" },
    { sort: "first_name" },
    { secondVisit: true },
    { emailColumn: true },
    { paper: "letter" },
  ] as Array<Partial<AttendanceSheetOptions>>) {
    changeOptions(patch);
    assert.equal(
      prepared(),
      "true",
      `${Object.keys(patch)[0]} keeps the sheet`,
    );
    assert.equal(printButton().label, "Print again");
  }
  assert.equal(printable().options?.density, "comfortable");
  assert.equal(printable().sheets[0].layout.rowsPerPage, 19);
  assert.equal(printable().sheets[0].code, "A140-0000");
  await printButton().click();
  assert.equal(requests.length, 2);
  assert.equal(harness.prints, 2);
} else if (scenario === "roster-change") {
  harness.sessions = [session("morning"), session("afternoon", 13)];
  harness.roster = {
    morning: [person("Maya Rivera"), person("Alex Abbott")],
    afternoon: [person("Sam Stone")],
  };
  render();
  panel().onSelectedChange(["morning"]);
  render();
  await printButton().click();
  assert.equal(prepared(), "true");
  assert.equal(requests[0].blankRows, 10);

  // Walk-in lines are recorded with the snapshot, so it must be prepared again.
  changeOptions({ walkInLines: 15 });
  assert.equal(prepared(), "false");
  assert.equal(badge(), "Not printed yet");
  assert.equal(printButton().label, "Print 1 page");
  assert.equal(printable().sheets[0].code, null);
  assert.equal(harness.prints, 1);
  await printButton().click();
  assert.notEqual(requests[1].requestId, requests[0].requestId);
  assert.equal(requests[1].blankRows, 15);
  assert.equal(prepared(), "true");
  assert.equal(harness.prints, 2);

  // So do the sheet style, the sessions and the grouping question.
  const resets: Array<[string, () => void]> = [
    ["style", () => panel().onOptionsChange({ style: "blank" })],
    ["sessions", () => panel().onSelectedChange(["morning", "afternoon"])],
    ["grouping", () => panel().onGroupFieldChange("")],
  ];
  for (const [label, change] of resets) {
    change();
    render();
    assert.equal(prepared(), "false", `Changing ${label} needs a new snapshot`);
    await printButton().click();
    assert.equal(prepared(), "true");
  }
  assert.equal(requests.length, 5);
  assert.equal(
    new Set(requests.map((request) => request.requestId)).size,
    5,
    "Each new snapshot is a new request",
  );
  assert.deepEqual(
    requests[2].blankRows,
    0,
    "A blank sheet snapshots no walk-in rows",
  );
  assert.deepEqual(requests[4].scheduleIds, ["morning", "afternoon"]);
  assert.equal(harness.prints, 5);
} else if (scenario === "sessions") {
  harness.sessions = [session("morning"), session("afternoon", 13)];
  harness.roster = {
    morning: [person("Maya Rivera"), person("Alex Abbott")],
    afternoon: Array.from({ length: 30 }, (_, index) =>
      person(`Volunteer${index} Family${String(index).padStart(2, "0")}`),
    ),
  };
  render();
  assert.deepEqual(
    panel().selected,
    [],
    "Several sessions are chosen, not assumed",
  );
  assert.deepEqual(panel().sessionCounts, { morning: 2, afternoon: 30 });
  assert.equal(status(), "Choose a session");
  assert.equal(printButton().disabled, true);
  assert.equal(printButton().label, "Print 0 pages");
  assert.deepEqual(printable().sheets, []);
  assert.ok(hasText("Choose at least one session to see its sheet."));

  panel().onSelectedChange(["afternoon"]);
  render();
  panel().onSelectedChange(["afternoon", "morning"]);
  render();
  const sheets = printable().sheets;
  // The preview lists sessions in the project's order, whatever was clicked.
  assert.deepEqual(
    sheets.map((sheet) => [
      sheet.key,
      sheet.sessionLabel,
      sheet.layout.nameLines,
    ]),
    [
      ["preview-morning", "morning session", 2],
      ["preview-afternoon", "afternoon session", 30],
    ],
  );
  assert.deepEqual(names(sheets[0]), ["Abbott, Alex", "Rivera, Maya"]);
  assert.deepEqual(
    sheets.map((sheet) => [sheet.startsAt, sheet.endsAt]),
    harness.sessions.map((entry) => [entry.startsAt, entry.endsAt]),
  );
  assert.equal(printButton().label, "Print 3 pages");
  assert.equal(printButton().disabled, false);
  assert.equal(status(), "3 pages · 32 names · 20 blank lines · US Letter");

  await printButton().click();
  assert.deepEqual([...(requests[0].scheduleIds as string[])].sort(), [
    "afternoon",
    "morning",
  ]);
  assert.deepEqual(
    printable()
      .sheets.map((sheet) => sheet.code)
      .sort(),
    ["B250-0000", "C360-0000"],
  );
  assert.equal(
    harness.prints,
    1,
    "Every chosen session harness.prints in one job",
  );

  panel().onSelectedChange([]);
  render();
  assert.equal(prepared(), "false");
  assert.equal(printButton().disabled, true);

  harness.sessions = [];
  harness.roster = {};
  remount();
  render();
  assert.equal(status(), "No sessions to print");
  assert.equal(printButton().disabled, true);
  assert.ok(hasText("This project has no sessions that can be printed."));
} else if (scenario === "blank") {
  harness.roster = { oneTime: [] };
  render();
  // With nobody signed up, empty sign-in lines are the useful default.
  assert.equal(panel().options.style, "blank");
  const perPage = sheetRowsPerPage(panel().options);
  assert.equal(status(), `2 pages · ${2 * perPage} blank lines · US Letter`);
  assert.equal(printButton().label, "Print 2 pages");
  assert.equal(hasText("Nobody has signed up yet"), false);

  changeOptions({ style: "roster" });
  assert.ok(hasText("Nobody has signed up yet"));
  assert.equal(status(), "1 page · 10 blank lines · US Letter");
  changeOptions({ style: "blank", blankPages: 11 });
  assert.equal(hasText("Nobody has signed up yet"), false);
  assert.equal(printButton().label, "Print 11 pages");

  await printButton().click();
  assert.deepEqual(requests[0], {
    projectId,
    requestId: requests[0].requestId,
    scheduleIds: ["oneTime"],
    blankRows: 0,
    continuationRows: 0,
  });
  assert.equal(prepared(), "true");
  assert.equal(harness.prints, 1);
  assert.equal(printable().sheets[0].layout.pages.length, 11);
  assert.equal(printable().sheets[0].layout.nameLines, 0);
  // Eleven pages still fit one round of photos, which are read ten at a time.
  assert.ok(
    hasText(
      " After the event, scan the QR code on any page to start reading the sheets.",
    ),
  );
  assert.ok(!hasText("pages at a time"));
} else if (scenario === "grouped") {
  harness.groupFields = [
    {
      key: "unit",
      label: "Student or adult?",
      options: [
        { value: "students", label: "Students" },
        { value: "adults", label: "Adults" },
      ],
    },
  ];
  harness.roster = {
    oneTime: [
      person("Maya Rivera", { unit: "adults" }),
      person("Alex Abbott", { unit: "students" }),
      person("Sam Stone", { unit: "students" }),
      person("Devon Park", { unit: "" }),
    ],
  };
  render();
  assert.equal(panel().options.grouped, false);
  assert.deepEqual(titles(printable().sheets[0]), [null, "Not on the list?"]);

  panel().onGroupFieldChange("unit");
  render();
  assert.equal(panel().options.grouped, true);
  assert.equal(panel().groupFieldKey, "unit");
  changeOptions({ walkInLines: 0 });
  // Lists follow the order of the question's options, then unanswered.
  assert.deepEqual(titles(printable().sheets[0]), [
    "Students · 2",
    "Adults · 1",
    "Other · 1",
  ]);
  assert.equal(printButton().label, "Print 3 pages");

  preparedRows.oneTime = [
    signupRow(1, "Maya Rivera", "adults"),
    signupRow(2, "Alex Abbott", "students"),
    signupRow(3, "Sam Stone", "students"),
    signupRow(4, "Devon Park", ""),
    signupRow(5, "Late Signup", "adults"),
  ];
  await printButton().click();
  assert.deepEqual(requests[0], {
    projectId,
    requestId: requests[0].requestId,
    scheduleIds: ["oneTime"],
    blankRows: 0,
    continuationRows: 0,
    groupFieldKey: "unit",
  });
  assert.deepEqual(titles(printable().sheets[0]), [
    "Students · 2",
    "Adults · 2",
    "Other · 1",
  ]);
  assert.equal(harness.prints, 1);

  panel().onGroupFieldChange("");
  render();
  assert.equal(panel().options.grouped, false);
  assert.equal(prepared(), "false");
  assert.deepEqual(titles(printable().sheets[0]), [null]);
  await printButton().click();
  assert.equal(
    "groupFieldKey" in requests[1],
    false,
    "One list for everyone sends no grouping question",
  );
} else if (scenario === "not-hydrated") {
  harness.hydrated = false;
  render();
  assert.equal(printButton().disabled, true, "Printing waits for hydration");
  assert.equal(panel().disabled, true);
  assert.equal(
    find((props) => "data-hydrated" in props)!.props["data-hydrated"],
    false,
  );
  // Server markup cannot know the origin; it must not print a broken link.
  assert.equal(
    printable().sheets[0].scanUrl,
    `https://lets-assist.com/projects/${projectId}/paper-signups?mode=scan`,
  );
} else if (scenario === "preview-fit") {
  let observed = 0;
  Object.assign(globalThis, {
    ResizeObserver: class {
      observe() {
        observed += 1;
      }
      disconnect() {}
    },
  });
  harness.sessions = [session("morning"), session("afternoon", 13)];
  harness.roster = {
    morning: [person("Maya Rivera")],
    afternoon: [person("Sam Stone")],
  };
  render();
  const frameRef = () =>
    find((props) => typeof props.ref === "function")?.props.ref as
      ((node: unknown) => void) | undefined;
  const zoom = () =>
    (
      find(
        (props) => typeof (props.style as { zoom?: number })?.zoom === "number",
      )?.props.style as { zoom: number }
    ).zoom;
  // Nothing is chosen yet, so no preview is mounted to measure.
  assert.equal(frameRef(), undefined);
  panel().onSelectedChange(["morning"]);
  render();
  // The preview mounts after the choice; measuring it then shrinks the sheet
  // to the width of a phone instead of leaving it clipped at full size.
  frameRef()!({ clientWidth: 360 });
  render();
  assert.ok(observed > 0, "The mounted preview is observed for resizes");
  assert.ok(zoom() < 0.5, `zoom ${zoom()} should fit a 360px frame`);
} else {
  throw new Error(`Unknown scenario: ${scenario}`);
}
