import { describe, expect, test } from "bun:test";

import type {
  PaperSignupExtraction,
  PaperSignupRow,
} from "@/lib/ai/paper-signup-schema";
import { nameTokenKey } from "@/lib/projects/paper-signup/matching";
import type { Project } from "@/types";
import {
  createPrintedRosterResolver,
  indexSessionSignups,
  newStagingState,
  stageExtractedPage,
  type PrintedSheetRoster,
  type ScanCandidate,
  type StagingState,
} from "./scan-staging";

const projectId = "c4000000-0000-4000-8000-000000000001";
const batchId = "c4000000-0000-4000-8000-000000000002";
const sheetId = "91c205a3-0000-4000-8000-000000000003";
const otherSheetId = "4f00aa10-0000-4000-8000-000000000004";
const timezone = "America/Los_Angeles";
// 9:00 AM to 12:00 PM Pacific on 2026-09-20.
const window = {
  startsAt: Date.parse("2026-09-20T16:00:00Z"),
  endsAt: Date.parse("2026-09-20T19:00:00Z"),
};
const project = {
  id: projectId,
  event_type: "oneTime",
  schedule: {
    oneTime: { date: "2026-09-20", startTime: "09:00", endTime: "12:00" },
  },
} as unknown as Project;

const field = (value: string | null, confidence = value === null ? 0 : 1) => ({
  value,
  confidence,
});

function line(overrides: Partial<PaperSignupRow> = {}): PaperSignupRow {
  return {
    sheetRowNumber: 1,
    name: field("Rivera, Maya"),
    email: field(null),
    phone: field(null),
    timeIn: field("9:05 AM"),
    timeOut: field("11:45 AM"),
    signaturePresent: false,
    rowConfidence: 0.97,
    ...overrides,
  };
}

function page(
  rows: PaperSignupRow[],
  overrides: Partial<PaperSignupExtraction> = {},
): PaperSignupExtraction {
  return {
    sheetLegible: true,
    detectedColumns: ["#", "Name", "Time in", "Time out", "#"],
    rows,
    ...overrides,
  };
}

function candidate(
  signupId: string | null,
  name: string,
  overrides: Partial<ScanCandidate> = {},
): ScanCandidate {
  return {
    signupId,
    userId: signupId ? `user-of-${signupId}` : null,
    anonymousId: null,
    scheduleId: "oneTime",
    name,
    email: null,
    phone: null,
    ...overrides,
  };
}

const maya = candidate("signup-maya", "Maya Rivera");
const alex = candidate("signup-alex", "Alex Abbott");
const roster = (
  entries: Array<[name: string, signups: string[]]>,
  overrides: Partial<PrintedSheetRoster> = {},
): PrintedSheetRoster => ({
  sheetId,
  inSession: true,
  signupsByName: new Map(
    entries.map(([name, signups]) => [nameTokenKey(name), signups]),
  ),
  ...overrides,
});

function stage(
  extraction: PaperSignupExtraction,
  options: {
    state?: StagingState;
    candidates?: ScanCandidate[];
    printed?: PrintedSheetRoster | null;
    sessionSignupsByName?: Map<string, string[]>;
    image?: { id: string; sequence: number };
    modelId?: string | null;
  } = {},
) {
  const state = options.state ?? newStagingState();
  stageExtractedPage({
    state,
    batchId,
    projectId,
    image: options.image ?? { id: "photo-a", sequence: 0 },
    extraction,
    modelId:
      options.modelId === undefined ? "fictional/quality" : options.modelId,
    window,
    timezone,
    candidates: options.candidates ?? [maya, alex],
    printed: options.printed ?? null,
    sessionSignupsByName: options.sessionSignupsByName ?? new Map(),
  });
  return state;
}

describe("stageExtractedPage with a printed roster", () => {
  test("a typeset name that is one line of the snapshot identifies that signup", () => {
    const typeset = line({
      namePrinted: true,
      printedRowNumber: 14,
      timeIn: field("9:05", 0.96),
      timeOut: field("12", 0.93),
    });
    const { rows } = stage(page([typeset], { pageNumber: 2 }), {
      printed: roster([
        ["Rivera, Maya", ["signup-maya"]],
        ["Abbott, Alex", ["signup-alex"]],
      ]),
      image: { id: "photo-b", sequence: 1 },
    });
    expect(rows).toEqual([
      {
        batch_id: batchId,
        project_id: projectId,
        image_id: "photo-b",
        sheet_row_number: 1,
        raw_extraction: {
          ...typeset,
          reviewHints: {
            photoNumber: 2,
            pageNumber: 2,
            printedRowNumber: 14,
            printedRoster: true,
            meridiemAssumed: true,
            otherSession: false,
          },
        },
        overall_confidence: 0.97,
        model_id: "fictional/quality",
        name: "Rivera, Maya",
        email: null,
        phone: null,
        attendance_intervals: [
          {
            checkIn: "2026-09-20T16:05:00.000Z",
            checkOut: "2026-09-20T19:00:00.000Z",
          },
        ],
        review_acknowledged: false,
        identity_confirmed: false,
        check_in_time: "2026-09-20T16:05:00.000Z",
        check_out_time: "2026-09-20T19:00:00.000Z",
        signature_present: false,
        match_kind: "existing_signup",
        match_signup_id: "signup-maya",
        match_user_id: "user-of-signup-maya",
        match_anonymous_id: null,
        match_score: 1,
        match_reasons: ["printed_roster"],
        decision: "include",
        outcome_detail: null,
      },
    ]);
  });

  for (const source of ["snapshot", "session fallback"] as const) {
    test(`conflicting printed name and exact email require review with the ${source}`, () => {
      const byName = new Map([[nameTokenKey(maya.name), [maya.signupId!]]]);
      const [staged] = stage(
        page([line({ namePrinted: true, email: field("Alex@example.test") })]),
        {
          candidates: [maya, { ...alex, email: "alex@example.test" }],
          sessionSignupsByName: byName,
          printed:
            source === "snapshot"
              ? { sheetId, inSession: true, signupsByName: byName }
              : null,
        },
      ).rows;
      expect(staged).toMatchObject({
        match_signup_id: alex.signupId,
        match_reasons: ["exact_email", "printed_contact_conflict"],
        decision: "pending",
        identity_confirmed: false,
      });
      expect(staged.raw_extraction.reviewHints?.printedRoster).toBe(false);
    });
  }

  test("an email shared by two volunteers still needs review when its first match is the printed signup", () => {
    const email = "family@example.test";
    const [staged] = stage(
      page([line({ namePrinted: true, email: field(email) })]),
      {
        candidates: [
          { ...maya, email },
          { ...alex, email },
        ],
        printed: roster([["Rivera, Maya", [maya.signupId!]]]),
      },
    ).rows;
    expect(staged.decision).toBe("pending");
    expect(staged.match_reasons).toContain("printed_contact_conflict");
  });

  test("a matching email for the same volunteer in two sessions keeps the printed signup", () => {
    const email = "maya@example.test";
    const [staged] = stage(
      page([line({ namePrinted: true, email: field(email) })]),
      {
        candidates: [
          {
            ...maya,
            email,
            signupId: "earlier-session",
            scheduleId: "earlier",
          },
          { ...maya, email },
        ],
        printed: roster([["Rivera, Maya", [maya.signupId!]]]),
      },
    ).rows;
    expect(staged).toMatchObject({
      match_signup_id: maya.signupId,
      match_reasons: ["printed_roster"],
      decision: "include",
      outcome_detail: null,
    });
  });

  test("the snapshot settles a name that fuzzy matching alone finds ambiguous", () => {
    const elsewhere = candidate("signup-other-maya", "Maya Rivera", {
      scheduleId: "afternoon",
    });
    const candidates = [maya, elsewhere];
    const typeset = page([line({ namePrinted: true })]);

    const [verified] = stage(typeset, {
      candidates,
      printed: roster([["Rivera, Maya", ["signup-maya"]]]),
    }).rows;
    expect(verified.match_signup_id).toBe("signup-maya");
    expect(verified.match_reasons).toEqual(["printed_roster"]);
    expect(verified.outcome_detail).toBeNull();
    expect(verified.decision).toBe("include");

    // Without the snapshot the same line is a coin flip between two people.
    const [unverified] = stage(typeset, { candidates }).rows;
    expect(unverified.outcome_detail).toBe("ambiguous_name_match");
    expect(unverified.decision).toBe("pending");
  });

  test("a name the model did not classify is still checked against the page's snapshot", () => {
    const [staged] = stage(page([line()]), {
      printed: roster([["Rivera, Maya", ["signup-maya"]]]),
    }).rows;
    expect(staged.match_reasons).toEqual(["printed_roster"]);
    expect(staged.raw_extraction.reviewHints?.printedRoster).toBe(true);
  });

  test("a handwritten name on a roster page is matched like any walk-in", () => {
    const [staged] = stage(
      page([line({ namePrinted: false, name: field("Maya Rivera") })]),
      { printed: roster([["Rivera, Maya", ["signup-maya"]]]) },
    ).rows;
    expect(staged.match_signup_id).toBe("signup-maya");
    expect(staged.match_reasons).toEqual(["exact_name"]);
    expect(staged.match_score).toBe(0.9);
    expect(staged.raw_extraction.reviewHints?.printedRoster).toBe(false);
  });

  test("a typeset name that is not on the snapshot is not verified", () => {
    const [staged] = stage(
      page([line({ namePrinted: true, name: field("Stone, Sam") })]),
      { printed: roster([["Rivera, Maya", ["signup-maya"]]]) },
    ).rows;
    expect(staged.match_kind).toBe("none");
    expect(staged.match_signup_id).toBeNull();
    expect(staged.match_score).toBeNull();
    expect(staged.match_reasons).toEqual([]);
    expect(staged.raw_extraction.reviewHints?.printedRoster).toBe(false);
  });

  test("a snapshot signup that is no longer a candidate is not verified", () => {
    const [staged] = stage(page([line({ namePrinted: true })]), {
      candidates: [alex],
      printed: roster([["Rivera, Maya", ["signup-withdrawn"]]]),
    }).rows;
    expect(staged.match_signup_id).toBeNull();
    expect(staged.raw_extraction.reviewHints?.printedRoster).toBe(false);
  });

  test("two people printed under one name are not verified and are flagged", () => {
    const twin = candidate("signup-twin", "Maya Rivera");
    const [staged] = stage(page([line({ namePrinted: true })]), {
      candidates: [maya, twin],
      printed: roster([["Rivera, Maya", ["signup-maya", "signup-twin"]]]),
    }).rows;
    expect(staged.match_reasons).not.toContain("printed_roster");
    expect(staged.raw_extraction.reviewHints?.printedRoster).toBe(false);
    expect(staged.outcome_detail).toBe("ambiguous_name_match");
    expect(staged.decision).toBe("pending");
    expect(staged.identity_confirmed).toBe(false);
    // The proposal is only the earliest candidate, never a confirmation.
    expect(staged.match_signup_id).toBe("signup-maya");
    expect(staged.match_score).toBe(0.85);
  });
});

describe("stageExtractedPage without a readable sheet code", () => {
  const sessionSignupsByName = new Map([
    [nameTokenKey("Maya Rivera"), ["signup-maya"]],
  ]);

  test("a typeset name falls back to the session's current signups", () => {
    const [staged] = stage(
      page([line({ namePrinted: true, printedRowNumber: 3 })]),
      { printed: null, sessionSignupsByName },
    ).rows;
    expect(staged.match_signup_id).toBe("signup-maya");
    expect(staged.match_score).toBe(1);
    expect(staged.match_reasons).toEqual(["printed_roster"]);
    expect(staged.raw_extraction.reviewHints).toEqual({
      photoNumber: 1,
      pageNumber: null,
      printedRowNumber: 3,
      printedRoster: true,
      meridiemAssumed: false,
      otherSession: false,
    });
  });

  test("the fallback needs the model to have seen a typeset name", () => {
    for (const namePrinted of [false, undefined]) {
      const [staged] = stage(page([line({ namePrinted })]), {
        printed: null,
        sessionSignupsByName,
      }).rows;
      expect(staged.match_reasons).toEqual(["swapped_name"]);
      expect(staged.match_score).toBe(0.85);
      expect(staged.raw_extraction.reviewHints?.printedRoster).toBe(false);
    }
  });

  test("the fallback also refuses a name shared by two session signups", () => {
    const twin = candidate("signup-twin", "Maya Rivera");
    const [staged] = stage(page([line({ namePrinted: true })]), {
      candidates: [maya, twin],
      printed: null,
      sessionSignupsByName: new Map([
        [nameTokenKey("Maya Rivera"), ["signup-maya", "signup-twin"]],
      ]),
    }).rows;
    expect(staged.match_reasons).not.toContain("printed_roster");
    expect(staged.outcome_detail).toBe("ambiguous_name_match");
  });
});

describe("stageExtractedPage for a sheet printed for another session", () => {
  const otherSession = roster([], {
    sheetId: otherSheetId,
    inSession: false,
  });

  test("the page is never verified against a roster and every line says so", () => {
    const { rows } = stage(
      page([
        line({ namePrinted: true }),
        line({ namePrinted: false, name: field("Unlisted Visitor") }),
      ]),
      {
        printed: otherSession,
        // Even the session fallback must not vouch for another session's page.
        sessionSignupsByName: new Map([
          [nameTokenKey("Maya Rivera"), ["signup-maya"]],
        ]),
      },
    );
    expect(rows).toHaveLength(2);
    for (const staged of rows) {
      expect(staged.match_reasons).not.toContain("printed_roster");
      expect(staged.raw_extraction.reviewHints?.printedRoster).toBe(false);
      expect(staged.raw_extraction.reviewHints?.otherSession).toBe(true);
    }
    // Ordinary name matching still proposes the person for the reviewer.
    expect(rows[0].match_signup_id).toBe("signup-maya");
    expect(rows[0].match_reasons).toEqual(["swapped_name"]);
    expect(rows[1].match_kind).toBe("none");
  });
});

describe("stageExtractedPage lines that are not attendance", () => {
  test("a typeset name nobody wrote beside is dropped", () => {
    const empty = line({
      namePrinted: true,
      timeIn: field(null),
      timeOut: field(null),
    });
    const state = stage(
      page([
        empty,
        {
          ...empty,
          intervals: [{ timeIn: field(null), timeOut: field(null) }],
        },
        { ...empty, intervals: [{ timeIn: field(""), timeOut: field("") }] },
      ]),
      { printed: roster([["Rivera, Maya", ["signup-maya"]]]) },
    );
    expect(state.rows).toEqual([]);
    expect(state.seen).toEqual([]);
    expect(state.nextRowNumber).toBe(1);
  });

  test("any mark beside a typeset name keeps the line", () => {
    const empty = line({
      namePrinted: true,
      timeIn: field(null),
      timeOut: field(null),
    });
    const { rows } = stage(
      page([
        { ...empty, timeIn: field("9:10") },
        { ...empty, signaturePresent: true },
        { ...empty, email: field("maya.rivera@example.test") },
        {
          ...empty,
          intervals: [
            { timeIn: field(null), timeOut: field(null) },
            { timeIn: field(null), timeOut: field("11:30") },
          ],
        },
      ]),
    );
    expect(rows.map((staged) => staged.sheet_row_number)).toEqual([1, 2, 3, 4]);
  });

  test("a handwritten or unclassified name without times is kept for review", () => {
    const { rows } = stage(
      page([
        line({ namePrinted: false, timeIn: field(null), timeOut: field(null) }),
        line({ timeIn: field(null), timeOut: field(null) }),
      ]),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].attendance_intervals).toEqual([
      { checkIn: null, checkOut: null },
    ]);
  });

  test("dropped lines leave no gap in the review numbering", () => {
    const { rows } = stage(
      page([
        line({ namePrinted: true, name: field("Abbott, Alex") }),
        line({
          namePrinted: true,
          timeIn: field(null),
          timeOut: field(null),
        }),
        line({ namePrinted: true }),
      ]),
    );
    expect(
      rows.map((staged) => [staged.sheet_row_number, staged.name]),
    ).toEqual([
      [1, "Abbott, Alex"],
      [2, "Rivera, Maya"],
    ]);
  });
});

describe("stageExtractedPage repeated people", () => {
  const printed = roster([
    ["Rivera, Maya", ["signup-maya"]],
    ["Abbott, Alex", ["signup-alex"]],
  ]);

  test("the same signup on two photos is flagged with the first line's number", () => {
    const state = newStagingState();
    stage(
      page([
        line({ namePrinted: true, name: field("Abbott, Alex") }),
        line({ namePrinted: true }),
      ]),
      { state, printed },
    );
    stage(page([line({ namePrinted: true, timeIn: field("10:30 AM") })]), {
      state,
      printed,
      image: { id: "photo-b", sequence: 1 },
    });
    expect(
      state.rows.map((staged) => [
        staged.sheet_row_number,
        staged.image_id,
        staged.outcome_detail,
        staged.decision,
      ]),
    ).toEqual([
      [1, "photo-a", null, "include"],
      [2, "photo-a", null, "include"],
      [3, "photo-b", "duplicate_of_row_2", "pending"],
    ]);
    expect(state.rows[2].raw_extraction.reviewHints?.photoNumber).toBe(2);
    expect(state.nextRowNumber).toBe(4);
  });

  test("a repeated email is flagged even when the names differ", () => {
    const { rows } = stage(
      page([
        line({
          namePrinted: false,
          name: field("Unlisted Visitor"),
          email: field("Visitor@Example.test"),
        }),
        line({
          namePrinted: false,
          name: field("U. Visitor"),
          email: field("visitor@example.test"),
        }),
      ]),
    );
    expect(rows[0].email).toBe("visitor@example.test");
    expect(rows[1].outcome_detail).toBe("duplicate_of_row_1");
    expect(rows[1].decision).toBe("pending");
  });

  test("a handwritten name written twice is flagged without any signup", () => {
    const { rows } = stage(
      page([
        line({ namePrinted: false, name: field("Unlisted Visitor") }),
        line({ namePrinted: false, name: field("Different Person") }),
        line({ namePrinted: false, name: field("Visitor Unlisted") }),
      ]),
      { candidates: [] },
    );
    expect(rows.map((staged) => staged.outcome_detail)).toEqual([
      null,
      null,
      "duplicate_of_row_1",
    ]);
  });

  test("two different people sharing a name are ambiguous first, not duplicates", () => {
    const twin = candidate("signup-twin", "Maya Rivera");
    const { rows } = stage(
      page([
        line({ namePrinted: false, name: field("Maya Rivera") }),
        line({ namePrinted: false, name: field("Maya Rivera") }),
      ]),
      { candidates: [maya, twin] },
    );
    expect(rows.map((staged) => staged.outcome_detail)).toEqual([
      "ambiguous_name_match",
      "ambiguous_name_match",
    ]);
    expect(rows.map((staged) => staged.decision)).toEqual([
      "pending",
      "pending",
    ]);
  });
});

describe("stageExtractedPage times", () => {
  const assumed = (staged: { raw_extraction: PaperSignupRow }) =>
    (staged.raw_extraction as { reviewHints?: { meridiemAssumed: boolean } })
      .reviewHints?.meridiemAssumed;

  test("records when AM or PM was placed from the session hours", () => {
    const { rows } = stage(
      page([
        line({ timeIn: field("9:05"), timeOut: field("11:45") }),
        line({
          name: field("Abbott, Alex"),
          timeIn: field("9:05 AM"),
          timeOut: field("11:45 AM"),
        }),
        line({
          name: field("Unlisted Visitor"),
          timeIn: field("09:05"),
          timeOut: field("11:45"),
        }),
      ]),
    );
    expect(rows.map(assumed)).toEqual([true, false, true]);
    for (const staged of rows)
      expect(staged.attendance_intervals).toEqual([
        {
          checkIn: "2026-09-20T16:05:00.000Z",
          checkOut: "2026-09-20T18:45:00.000Z",
        },
      ]);
  });

  test("an unreadable or missing time stays empty and is not an assumption", () => {
    const [staged] = stage(
      page([line({ timeIn: field("9:05 AM"), timeOut: field("smudge", 0.2) })]),
    ).rows;
    expect(staged.attendance_intervals).toEqual([
      { checkIn: "2026-09-20T16:05:00.000Z", checkOut: null },
    ]);
    expect(staged.check_out_time).toBeNull();
    expect(assumed(staged)).toBe(false);
  });

  test("written times outside the session are kept, not moved to the schedule", () => {
    const [staged] = stage(
      page([line({ timeIn: field("8:40"), timeOut: field("1:20 PM") })]),
    ).rows;
    expect(staged.attendance_intervals).toEqual([
      {
        checkIn: "2026-09-20T15:40:00.000Z",
        checkOut: "2026-09-20T20:20:00.000Z",
      },
    ]);
    expect(assumed(staged)).toBe(true);
  });

  test("every written visit is kept and one assumed time flags the line", () => {
    const [staged] = stage(
      page([
        line({
          timeIn: field("9:00 AM"),
          timeOut: field("11:50 AM"),
          intervals: [
            { timeIn: field("9:00 AM"), timeOut: field("10:00 AM") },
            { timeIn: field("10:30"), timeOut: field(null) },
            { timeIn: field("11:00 AM"), timeOut: field("11:50 AM") },
          ],
        }),
      ]),
    ).rows;
    expect(staged.attendance_intervals).toEqual([
      {
        checkIn: "2026-09-20T16:00:00.000Z",
        checkOut: "2026-09-20T17:00:00.000Z",
      },
      { checkIn: "2026-09-20T17:30:00.000Z", checkOut: null },
      {
        checkIn: "2026-09-20T18:00:00.000Z",
        checkOut: "2026-09-20T18:50:00.000Z",
      },
    ]);
    expect(staged.check_in_time).toBe("2026-09-20T16:00:00.000Z");
    expect(staged.check_out_time).toBe("2026-09-20T18:50:00.000Z");
    expect(assumed(staged)).toBe(true);
  });
});

describe("stageExtractedPage review defaults", () => {
  test("nothing is ever staged as reviewed or identity-confirmed", () => {
    const { rows } = stage(
      page([
        line({ namePrinted: true }),
        line({
          name: field("Abbott, Alex"),
          email: field("alex@example.test"),
        }),
      ]),
      {
        candidates: [maya, { ...alex, email: "alex@example.test" }],
        printed: roster([["Rivera, Maya", ["signup-maya"]]]),
      },
    );
    expect(rows.map((staged) => staged.match_score)).toEqual([1, 1]);
    for (const staged of rows) {
      expect(staged.review_acknowledged).toBe(false);
      expect(staged.identity_confirmed).toBe(false);
    }
  });

  test("a doubtfully read email or a nameless line is left for the reviewer", () => {
    const { rows } = stage(
      page([
        line({
          name: field("Unlisted Visitor"),
          email: field("visitor@example.test", 0.79),
        }),
        line({
          name: field("Second Visitor"),
          email: field("second@example.test", 0.8),
        }),
        line({ name: field(null), email: field("not an email") }),
        line({ name: field("   "), phone: field(" 555-010-1234 ") }),
      ]),
      { candidates: [] },
    );
    expect(rows.map((staged) => staged.decision)).toEqual([
      "pending",
      "include",
      "pending",
      "pending",
    ]);
    expect(rows[2].email).toBeNull();
    expect(rows[3].name).toBeNull();
    expect(rows[3].phone).toBe("555-010-1234");
  });

  test("the model's own output is stored untouched beside the hints", () => {
    const original = line({
      namePrinted: true,
      printedRowNumber: 7,
      notes: "Fictional margin note",
      name: field("  Rivera, Maya ", 0.88),
    });
    const [staged] = stage(page([original]), { modelId: null }).rows;
    const { reviewHints, ...stored } = staged.raw_extraction;
    expect(stored).toEqual(original);
    expect(reviewHints?.printedRowNumber).toBe(7);
    expect(staged.name).toBe("Rivera, Maya");
    expect(staged.model_id).toBeNull();
    expect(staged.overall_confidence).toBe(0.97);
  });
});

describe("indexSessionSignups", () => {
  test("indexes only this session's signups by order-independent name", () => {
    const index = indexSessionSignups(
      [
        maya,
        candidate("signup-default", "Rivera Maya", { scheduleId: "default" }),
        candidate("signup-afternoon", "Maya Rivera", {
          scheduleId: "afternoon",
        }),
        candidate("signup-unscheduled", "Maya Rivera", { scheduleId: null }),
        candidate(null, "Maya Rivera", { anonymousId: "guest-maya" }),
        candidate("signup-nameless", "  "),
        alex,
      ],
      new Set(["oneTime", "0", "default"]),
    );
    expect([...index]).toEqual([
      ["maya rivera", ["signup-maya", "signup-default"]],
      ["abbott alex", ["signup-alex"]],
    ]);
  });
});

type FakeRow = Record<string, unknown>;

/** A hand-built stand-in for the Supabase query builder the resolver uses. */
function fakeAdmin(tables: {
  project_attendance_print_sheets: FakeRow[];
  project_attendance_print_rows: FakeRow[];
}) {
  const reads: Array<{
    table: string;
    filters: Record<string, unknown>;
    limit: number | null;
    range: [number, number] | null;
  }> = [];
  let failure: { table: string; code: string } | null = null;
  const admin = {
    from(table: keyof typeof tables) {
      const filters: Record<string, unknown> = {};
      let limit: number | null = null;
      let range: [number, number] | null = null;
      const run = () => {
        reads.push({ table, filters: { ...filters }, limit, range });
        if (failure?.table === table)
          return { data: null, error: { code: failure.code } };
        let rows = tables[table].filter((row) =>
          Object.entries(filters).every(([key, value]) => row[key] === value),
        );
        if (range) rows = rows.slice(range[0], range[1] + 1);
        if (limit !== null) rows = rows.slice(0, limit);
        return { data: rows, error: null };
      };
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return query;
        },
        order: () => query,
        limit: (count: number) => {
          limit = count;
          return query;
        },
        range: (start: number, end: number) => {
          range = [start, end];
          return query;
        },
        then: (
          resolve: (result: ReturnType<typeof run>) => unknown,
          reject: (reason: unknown) => unknown,
        ) => Promise.resolve().then(run).then(resolve, reject),
      };
      return query;
    },
  };
  return {
    admin: admin as unknown as Parameters<
      typeof createPrintedRosterResolver
    >[0],
    reads,
    failOn(table: string, code: string) {
      failure = { table, code };
    },
  };
}

describe("createPrintedRosterResolver", () => {
  const printRow = (
    printed_name: string,
    signup_id: string | null,
    overrides: FakeRow = {},
  ) => ({
    project_id: projectId,
    sheet_id: sheetId,
    row_kind: "signup",
    printed_name,
    signup_id,
    ...overrides,
  });
  const tables = () => ({
    project_attendance_print_sheets: [
      { id: sheetId, project_id: projectId, schedule_id: "default" },
      { id: otherSheetId, project_id: projectId, schedule_id: "afternoon" },
      {
        id: "91c205a3-9999-4999-8999-999999999999",
        project_id: "c4000000-0000-4000-8000-00000000ffff",
        schedule_id: "oneTime",
      },
    ],
    project_attendance_print_rows: [
      printRow("Maya Rivera", "signup-maya"),
      printRow("Alex Abbott", "signup-alex"),
      printRow("Rivera, Maya", "signup-twin"),
      printRow("", null, { row_kind: "walk_in" }),
      printRow("Withdrawn Person", null),
      printRow("  ", "signup-nameless"),
      printRow("Other Sheet", "signup-elsewhere", { sheet_id: otherSheetId }),
      printRow("Other Project", "signup-foreign", {
        project_id: "c4000000-0000-4000-8000-00000000ffff",
      }),
    ],
  });

  test("loads the snapshot a page was printed from, keyed by name", async () => {
    const { admin, reads } = fakeAdmin(tables());
    const resolve = createPrintedRosterResolver(admin, project, "oneTime");
    const printed = await resolve("91C2-05A3");
    expect(printed).toEqual({
      sheetId,
      // The sheet was stored under an alias of this session.
      inSession: true,
      signupsByName: new Map([
        ["maya rivera", ["signup-maya", "signup-twin"]],
        ["abbott alex", ["signup-alex"]],
      ]),
    });
    expect(reads).toEqual([
      {
        table: "project_attendance_print_sheets",
        filters: { project_id: projectId },
        limit: 500,
        range: null,
      },
      {
        table: "project_attendance_print_rows",
        filters: {
          project_id: projectId,
          sheet_id: sheetId,
          row_kind: "signup",
        },
        limit: null,
        range: [0, 999],
      },
    ]);
  });

  test("reads the sheet list and each roster once for a whole batch", async () => {
    const { admin, reads } = fakeAdmin(tables());
    const resolve = createPrintedRosterResolver(admin, project, "oneTime");
    const [first, second, misread] = await Promise.all([
      resolve("91C2-05A3"),
      resolve("91c2 05a3"),
      resolve("9IC2-O5A8"),
    ]);
    expect(second).toBe(first!);
    expect(misread).toBe(first!);
    expect(reads.map((read) => read.table)).toEqual([
      "project_attendance_print_sheets",
      "project_attendance_print_rows",
    ]);
  });

  test("a sheet printed for another session is recognized without reading its names", async () => {
    const { admin, reads } = fakeAdmin(tables());
    const resolve = createPrintedRosterResolver(admin, project, "oneTime");
    expect(await resolve("4F00-AA10")).toEqual({
      sheetId: otherSheetId,
      inSession: false,
      signupsByName: new Map(),
    });
    expect(reads.map((read) => read.table)).toEqual([
      "project_attendance_print_sheets",
    ]);
  });

  test("a missing code reads nothing and an unknown code resolves to no sheet", async () => {
    const { admin, reads } = fakeAdmin(tables());
    const resolve = createPrintedRosterResolver(admin, project, "oneTime");
    expect(await resolve(null)).toBeNull();
    expect(await resolve(undefined)).toBeNull();
    expect(await resolve("")).toBeNull();
    expect(reads).toEqual([]);
    expect(await resolve("0000-0000")).toBeNull();
    expect(await resolve("not a code")).toBeNull();
    expect(reads.map((read) => read.table)).toEqual([
      "project_attendance_print_sheets",
    ]);
  });

  test("a code only selects a sheet inside this project", async () => {
    const source = tables();
    source.project_attendance_print_sheets =
      source.project_attendance_print_sheets.filter(
        (sheet) => sheet.project_id !== projectId,
      );
    const { admin } = fakeAdmin(source);
    const resolve = createPrintedRosterResolver(admin, project, "oneTime");
    expect(await resolve("91C2-05A3")).toBeNull();
  });

  test("a roster longer than one page of rows is read completely", async () => {
    const source = tables();
    source.project_attendance_print_rows = Array.from(
      { length: 1001 },
      (_, index) => printRow(`Volunteer Number${index}`, `signup-${index}`),
    );
    const { admin, reads } = fakeAdmin(source);
    const printed = await createPrintedRosterResolver(
      admin,
      project,
      "oneTime",
    )("91C2-05A3");
    expect(printed?.signupsByName.size).toBe(1001);
    expect(printed?.signupsByName.get("number1000 volunteer")).toEqual([
      "signup-1000",
    ]);
    expect(
      reads
        .filter((read) => read.table === "project_attendance_print_rows")
        .map((read) => read.range),
    ).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  test("read failures abort instead of staging against an empty roster", async () => {
    const sheets = fakeAdmin(tables());
    sheets.failOn("project_attendance_print_sheets", "fictional_sheet_error");
    await expect(
      createPrintedRosterResolver(
        sheets.admin,
        project,
        "oneTime",
      )("91C2-05A3"),
    ).rejects.toThrow("Failed to load printed sheets: fictional_sheet_error");

    const rows = fakeAdmin(tables());
    rows.failOn("project_attendance_print_rows", "fictional_row_error");
    await expect(
      createPrintedRosterResolver(rows.admin, project, "oneTime")("91C2-05A3"),
    ).rejects.toThrow("Failed to load printed rows: fictional_row_error");
  });

  test("the resolved roster drives staging end to end", async () => {
    const { admin } = fakeAdmin(tables());
    const resolve = createPrintedRosterResolver(admin, project, "oneTime");
    const extraction = page(
      [
        line({ namePrinted: true, name: field("Abbott, Alex") }),
        line({ namePrinted: true }),
      ],
      { sheetCode: "91C2-05A3", pageNumber: 1 },
    );
    const { rows } = stage(extraction, {
      candidates: [maya, alex, candidate("signup-twin", "Maya Rivera")],
      printed: await resolve(extraction.sheetCode),
    });
    expect(
      rows.map((staged) => [staged.match_signup_id, staged.outcome_detail]),
    ).toEqual([
      ["signup-alex", null],
      ["signup-maya", "ambiguous_name_match"],
    ]);
    expect(rows[0].match_reasons).toEqual(["printed_roster"]);
  });
});
