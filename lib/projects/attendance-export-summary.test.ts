import assert from "node:assert/strict";
import test from "node:test";
import {
  attendanceExportCsv,
  buildAttendanceExportRecords,
  parseAttendanceExportFilters,
  type AttendanceExportRecord,
  type ExportCertificate,
  type ExportProject,
  type ExportSignup,
} from "./attendance-export";
import {
  attendanceHoursSummaryCsv,
  decimalHours,
  HOURS_SUMMARY_COLUMNS,
  splitParticipantName,
} from "./attendance-export-summary";
import {
  buildUnpublishedAttendanceRecords,
  type ExportRosterEntry,
} from "./attendance-export-unpublished";

const project: ExportProject = {
  id: "project-a",
  event_type: "oneTime",
  title: "Community cleanup",
  organization_id: "org-a",
  creator_id: "creator",
  can_be_managed_by_staff: true,
  project_timezone: "America/Los_Angeles",
  published: { oneTime: true },
  schedule: {
    oneTime: {
      date: "2026-09-19",
      startTime: "09:00",
      endTime: "15:00",
      volunteers: 10,
    },
  },
};
const signup: ExportSignup = {
  id: "signup-a",
  schedule_id: "oneTime",
  user_id: null,
  anonymous_id: "guest-a",
  status: "attended",
  attendance_revision: 2,
  check_in_time: "2026-09-19T16:00:00Z",
  check_out_time: "2026-09-19T18:45:00Z",
  profile: null,
  guest: { name: "Guest Example", email: "guest@example.test" },
};
const certificate: ExportCertificate = {
  id: "cert-a",
  signup_id: "signup-a",
  schedule_id: "oneTime",
  user_id: null,
  volunteer_name: "Guest Example",
  volunteer_email: "guest@example.test",
  event_start: signup.check_in_time!,
  event_end: signup.check_out_time!,
  credited_minutes: 165,
  attendance_revision: 2,
  type: "verified",
};
const filters = parseAttendanceExportFilters(
  new URLSearchParams("format=summary"),
  "project",
);
const [published] = buildAttendanceExportRecords(
  project,
  [signup],
  [certificate],
  [],
  filters,
);
const record = (
  overrides: Partial<AttendanceExportRecord>,
): AttendanceExportRecord => ({ ...published, ...overrides });
const parse = (csv: string) =>
  csv.split("\r\n").map((line) => (line ? line.slice(1, -1).split('","') : []));

test("summary columns keep their order and credit decimal hours beside minutes", () => {
  const csv = attendanceHoursSummaryCsv([published]);
  const [header, row] = parse(csv);
  assert.deepEqual(header, [...HOURS_SUMMARY_COLUMNS]);
  assert.deepEqual(header, [
    "Last name",
    "First name",
    "Email",
    "Event",
    "Date",
    "Hours",
    "Minutes",
    "Status",
    "Participant",
  ]);
  assert.deepEqual(row, [
    "Example",
    "Guest",
    "guest@example.test",
    "Community cleanup",
    "2026-09-19",
    "2.75",
    "165",
    "Published",
    "Guest",
  ]);
  assert.ok(csv.endsWith("\r\n"));
  // Identifiers and the visit JSON stay in the audit CSV and JSON exports.
  for (const absent of ["signup-a", "cert-a", "guest-a", "checkIn"])
    assert.ok(!csv.includes(absent));
});

test("hours round credited minutes to two decimals", () => {
  assert.deepEqual(
    [0, 1, 5, 10, 20, 50, 60, 90, 100, 165, 1440].map(decimalHours),
    [
      "0.00",
      "0.02",
      "0.08",
      "0.17",
      "0.33",
      "0.83",
      "1.00",
      "1.50",
      "1.67",
      "2.75",
      "24.00",
    ],
  );
  const [, row] = parse(
    attendanceHoursSummaryCsv([
      record({ creditedMinutes: 100, participantType: "account" }),
    ]),
  );
  assert.deepEqual(row.slice(5), ["1.67", "100", "Published", "Account"]);
});

test("names split on the last word, keep suffixes with given names, and read comma order", () => {
  const cases: [string | null, string, string][] = [
    ["Maya Okafor", "Okafor", "Maya"],
    ["Mary Ann Okafor", "Okafor", "Mary Ann"],
    ["  Maya \t  Okafor \n", "Okafor", "Maya"],
    ["Madonna", "Madonna", ""],
    ["Luis Ortega Jr", "Ortega", "Luis Jr"],
    ["Luis Ortega Jr.", "Ortega", "Luis Jr."],
    ["Luis Ortega, Jr.", "Ortega", "Luis Jr."],
    ["Henry Walsh III", "Walsh", "Henry III"],
    ["Henry Q. Walsh iv", "Walsh", "Henry Q. iv"],
    ["Okafor, Maya", "Okafor", "Maya"],
    ["Ortega, Luis Jr.", "Ortega", "Luis Jr."],
    ["De La Cruz, Ana", "De La Cruz", "Ana"],
    ["Ana de la Cruz", "Cruz", "Ana de la"],
    ["Ana Ruiz-Lopez", "Ruiz-Lopez", "Ana"],
    ["Sam V", "V", "Sam"],
    ["III", "III", ""],
    ["Jr.", "Jr.", ""],
    ["", "", ""],
    ["   ", "", ""],
    [null, "", ""],
  ];
  for (const [name, lastName, firstName] of cases)
    assert.deepEqual(
      splitParticipantName(name),
      { lastName, firstName },
      String(name),
    );
});

test("rows sort by date, event, last name, then first name without regard to case", () => {
  const rows = [
    record({ name: "Zoe Abbott", serviceDate: "2026-09-20" }),
    record({ name: "amy zimmer", projectTitle: "park Cleanup" }),
    record({ name: "Ben Abbott", projectTitle: "Park cleanup" }),
    record({ name: "Cara Young", serviceDate: null }),
    record({ name: "alex abbott", projectTitle: "Park cleanup" }),
    record({ name: "Dana Young", projectTitle: "Food drive" }),
    record({ name: "Alex Abbott", projectTitle: "Park cleanup", email: "2" }),
  ];
  const sorted = parse(attendanceHoursSummaryCsv(rows))
    .slice(1, 8)
    .map((row) => [row[4], row[3], row[0], row[1], row[2]].join("|"));
  assert.deepEqual(sorted, [
    "2026-09-19|Food drive|Young|Dana|guest@example.test",
    // Equal keys keep their export order: the sort is stable.
    "2026-09-19|Park cleanup|abbott|alex|guest@example.test",
    "2026-09-19|Park cleanup|Abbott|Alex|2",
    "2026-09-19|Park cleanup|Abbott|Ben|guest@example.test",
    "2026-09-19|park Cleanup|zimmer|amy|guest@example.test",
    "2026-09-20|Community cleanup|Abbott|Zoe|guest@example.test",
    "|Community cleanup|Young|Cara|guest@example.test",
  ]);
  assert.equal(rows[0].name, "Zoe Abbott", "the input order is untouched");
});

test("summary neutralizes spreadsheet formulas in every name part and quotes like the CSV", () => {
  const csv = attendanceHoursSummaryCsv([
    record({ name: '=HYPERLINK("x")', email: "a,b@example.test" }),
    record({ name: "=cmd|calc Rivera", projectTitle: '@One\n"two"' }),
    record({ name: "Ana +SUM(A1)", email: "-1@example.test" }),
    record({ name: " \t=2+2" }),
  ]);
  // A single-word name is a last name, so the formula lands in the first column.
  assert.ok(csv.includes('\r\n"\'=HYPERLINK(""x"")","","a,b@example.test",'));
  assert.ok(csv.includes('"Rivera","\'=cmd|calc",'));
  assert.ok(csv.includes('"\'@One\n""two"""'));
  assert.ok(csv.includes('"\'+SUM(A1)","Ana","\'-1@example.test",'));
  assert.ok(csv.includes('\r\n"\'=2+2","",'));
  assert.ok(!/(^|,|\n)"\s*[=+\-@]/u.test(csv));
  // The audit CSV escapes the same value the same way.
  assert.ok(
    attendanceExportCsv([record({ name: '=HYPERLINK("x")' })]).includes(
      '"\'=HYPERLINK(""x"")"',
    ),
  );
});

test("unpublished rows are omitted by default and visible with no hours when requested", () => {
  const pendingSignup: ExportSignup = {
    ...signup,
    id: "signup-b",
    anonymous_id: null,
    user_id: "account-b",
    profile: { full_name: "Priya Nair", email: "priya@example.test" },
    guest: null,
  };
  const roster: ExportRosterEntry = {
    id: "roster-a",
    scan_row_id: null,
    schedule_id: "oneTime",
    name: "Walk-in Example",
    check_in_time: "2026-09-19T16:00:00Z",
    check_out_time: "2026-09-19T17:00:00Z",
    attendance_intervals: null,
  };
  const build = (query: string) => {
    const parsed = parseAttendanceExportFilters(
      new URLSearchParams(query),
      "project",
    );
    return [
      ...buildAttendanceExportRecords(
        project,
        [signup, pendingSignup],
        [certificate],
        [],
        parsed,
      ),
      ...buildUnpublishedAttendanceRecords(project, [roster], [], parsed),
    ];
  };
  const defaults = build("format=summary");
  assert.deepEqual(
    parse(attendanceHoursSummaryCsv(defaults))
      .slice(1)
      .map((row) => row.join("|")),
    [
      "Example|Guest|guest@example.test|Community cleanup|2026-09-19|2.75|165|Published|Guest",
      "",
      "Total hours|2.75",
      "Rows|1",
      "",
    ],
  );
  const all = build("format=summary&includeUnpublished=true");
  // The summary serializes exactly the records the audit CSV would.
  assert.equal(
    attendanceExportCsv(all).trimEnd().split("\r\n").length - 1,
    all.length,
  );
  assert.deepEqual(
    parse(attendanceHoursSummaryCsv(all))
      .slice(1)
      .map((row) => row.join("|")),
    [
      "Example|Guest|guest@example.test|Community cleanup|2026-09-19|2.75|165|Published|Guest",
      "Example|Walk-in||Community cleanup|2026-09-19|||Unresolved|Guest",
      "Nair|Priya|priya@example.test|Community cleanup|2026-09-19|||Not published|Account",
      "",
      "Total hours|2.75",
      "Rows|3",
      "",
    ],
  );
  const [reviewRow] = parse(
    attendanceHoursSummaryCsv([
      record({
        participantType: "unresolved",
        publicationState: "unresolved",
        creditedMinutes: null,
      }),
    ]),
  ).slice(1);
  assert.deepEqual(reviewRow.slice(5), ["", "", "Unresolved", "Unresolved"]);
});

test("the footer totals minutes before rounding and follows one blank line", () => {
  const csv = attendanceHoursSummaryCsv([
    record({ name: "Ana Ruiz", creditedMinutes: 20 }),
    record({ name: "Ben Ruiz", creditedMinutes: 20 }),
    record({ name: "Cy Ruiz", creditedMinutes: 20 }),
    record({ name: "Di Ruiz", creditedMinutes: 0 }),
  ]);
  const lines = csv.split("\r\n");
  assert.equal(lines.length, 9);
  assert.deepEqual(lines.slice(5), [
    "",
    '"Total hours","1.00"',
    '"Rows","4"',
    "",
  ]);
  // Three rows of 0.33 are one credited hour, not 0.99.
  assert.equal(lines.slice(1, 4).filter((l) => l.includes('"0.33"')).length, 3);
  assert.ok(lines[4].includes('"0.00","0","Published"'));
  assert.equal(
    attendanceHoursSummaryCsv([]),
    [
      HOURS_SUMMARY_COLUMNS.map((column) => `"${column}"`).join(","),
      "",
      '"Total hours","0.00"',
      '"Rows","0"',
      "",
    ].join("\r\n"),
  );
});
