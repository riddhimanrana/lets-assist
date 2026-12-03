import { describe, expect, test } from "bun:test";

import {
  CLEAN_NAME_CONFIDENCE,
  CLEAN_TIME_CONFIDENCE,
  formatMinutes,
  sessionEndPatch,
  sessionTrimPatch,
  triageReviewRow,
  type TriageRow,
} from "./review-triage";

const window = {
  startsAt: Date.parse("2020-09-18T09:00:00Z"),
  endsAt: Date.parse("2020-09-18T12:00:00Z"),
};
const IN = "2020-09-18T09:05:00.000Z";
const OUT = "2020-09-18T11:35:00.000Z";

/** A line read cleanly from a printed roster and not yet confirmed. */
function row(overrides: Partial<TriageRow> = {}): TriageRow {
  return {
    outcome: "pending",
    outcomeDetail: null,
    decision: "include",
    savedAttendance: false,
    name: "Fictional Volunteer",
    email: null,
    matchSignupId: "fictional-signup",
    matchScore: 1,
    matchReasons: ["printed_roster"],
    fieldConfidence: { name: 1, email: 0, timeIn: 0.99, timeOut: 0.99 },
    attendanceIntervals: [{ checkIn: IN, checkOut: OUT }],
    reviewAcknowledged: false,
    identityConfirmed: false,
    timeExceptionReason: null,
    hints: { printedRoster: true, meridiemAssumed: false, otherSession: false },
    ...overrides,
  };
}

const codes = (target: TriageRow, label?: (row: number) => string) =>
  triageReviewRow(target, window, label).issues.map((issue) => issue.code);

describe("triageReviewRow buckets", () => {
  test("a clearly read roster line is clean and waits for the organizer", () => {
    expect(triageReviewRow(row(), window)).toEqual({
      bucket: "clean",
      issues: [],
      minutes: 150,
      needsReason: false,
      missingTimeOut: false,
    });
  });

  test("an exact unique match with a clear name is clean without a printed roster", () => {
    const triage = triageReviewRow(
      row({ hints: null, matchReasons: ["exact_name"], matchScore: 0.9 }),
      window,
    );
    expect(triage.bucket).toBe("clean");
    expect(triage.issues).toEqual([]);
  });

  test("a reviewed, identified, included line is confirmed", () => {
    const triage = triageReviewRow(
      row({ reviewAcknowledged: true, identityConfirmed: true }),
      window,
    );
    expect(triage.bucket).toBe("confirmed");
    expect(triage.issues).toEqual([]);
    expect(triage.minutes).toBe(150);
  });

  test("the organizer's confirmation overrides triage doubts", () => {
    const triage = triageReviewRow(
      row({
        reviewAcknowledged: true,
        identityConfirmed: true,
        matchSignupId: null,
        matchScore: null,
        matchReasons: [],
        hints: null,
        email: "walk-in@example.test",
        fieldConfidence: { name: 0.4, email: 0.5, timeIn: 0.5, timeOut: 0.5 },
      }),
      window,
    );
    expect(triage.bucket).toBe("confirmed");
  });

  test("a confirmation without both checks is not confirmed yet", () => {
    expect(
      triageReviewRow(row({ reviewAcknowledged: true }), window).bucket,
    ).toBe("clean");
    expect(
      triageReviewRow(row({ identityConfirmed: true }), window).bucket,
    ).toBe("clean");
  });

  test("saved and roster-only lines are saved", () => {
    for (const outcome of ["signup_created", "signup_updated", "roster_only"])
      expect(triageReviewRow(row({ outcome }), window)).toMatchObject({
        bucket: "saved",
        issues: [],
      });
    // A reference reconciled against existing attendance is final too.
    expect(
      triageReviewRow(
        row({
          outcome: "skipped",
          outcomeDetail: "reconciled_existing_attendance",
          savedAttendance: true,
        }),
        window,
      ).bucket,
    ).toBe("saved");
  });

  test("excluded drafts and combined sources are skipped", () => {
    expect(triageReviewRow(row({ decision: "exclude" }), window)).toMatchObject(
      { bucket: "skipped", issues: [] },
    );
    expect(
      triageReviewRow(
        row({
          decision: "exclude",
          outcome: "skipped",
          outcomeDetail: "combined_into:fictional-target",
        }),
        window,
      ).bucket,
    ).toBe("skipped");
    // A combined source stays skipped even if its target was saved.
    expect(
      triageReviewRow(
        row({
          decision: "include",
          outcome: "skipped",
          outcomeDetail: "combined_into:fictional-target",
          savedAttendance: true,
        }),
        window,
      ).bucket,
    ).toBe("skipped");
  });

  test("an exclusion does not hide attendance that is already saved", () => {
    expect(
      triageReviewRow(
        row({ decision: "exclude", outcome: "roster_only" }),
        window,
      ).bucket,
    ).toBe("saved");
    expect(
      triageReviewRow(
        row({ decision: "exclude", savedAttendance: true }),
        window,
      ).bucket,
    ).not.toBe("skipped");
  });

  test("a line with any issue needs attention", () => {
    const triage = triageReviewRow(
      row({ attendanceIntervals: [{ checkIn: IN, checkOut: null }] }),
      window,
    );
    expect(triage.bucket).toBe("attention");
    expect(triage.issues.length).toBeGreaterThan(0);
  });
});

describe("triageReviewRow time issues", () => {
  test("a lone visit without a time out is flagged and can be filled", () => {
    const triage = triageReviewRow(
      row({
        fieldConfidence: { name: 1, email: 0, timeIn: 1, timeOut: null },
        attendanceIntervals: [{ checkIn: IN, checkOut: null }],
      }),
      window,
    );
    expect(triage.missingTimeOut).toBe(true);
    expect(triage.minutes).toBeNull();
    expect(triage.issues).toEqual([
      { code: "missing_time_out", label: "No time out was written." },
    ]);
  });

  test("an unresolved written departure is checked against the sheet even at zero confidence", () => {
    for (const timeOut of [0, 0.99]) {
      const scanned = row({
        fieldConfidence: { name: 1, email: 0, timeIn: 1, timeOut },
        attendanceIntervals: [{ checkIn: IN, checkOut: null }],
      });
      expect(triageReviewRow(scanned, window).issues[0]?.label).toBe(
        "Check the departure time on the sheet.",
      );
      expect(sessionEndPatch(scanned, window)).toBeNull();
    }
  });

  test("a missing time out among several visits is an invalid-times issue", () => {
    const triage = triageReviewRow(
      row({
        attendanceIntervals: [
          { checkIn: IN, checkOut: "2020-09-18T10:00:00.000Z" },
          { checkIn: "2020-09-18T10:30:00.000Z", checkOut: null },
        ],
      }),
      window,
    );
    expect(triage.missingTimeOut).toBe(false);
    expect(triage.issues).toEqual([
      { code: "invalid_times", label: "Visit 2 needs both times and dates." },
    ]);
  });

  test("a time out without a time in is flagged", () => {
    const triage = triageReviewRow(
      row({
        fieldConfidence: { name: 1, email: 0, timeIn: null, timeOut: 1 },
        attendanceIntervals: [{ checkIn: null, checkOut: OUT }],
      }),
      window,
    );
    expect(triage.missingTimeOut).toBe(false);
    expect(triage.issues).toEqual([
      { code: "missing_time_in", label: "No time in was written." },
    ]);
  });

  test("times that cannot be counted report the first problem", () => {
    expect(
      triageReviewRow(
        row({ attendanceIntervals: [{ checkIn: OUT, checkOut: IN }] }),
        window,
      ).issues,
    ).toEqual([
      { code: "invalid_times", label: "Visit 1 must end after it starts." },
    ]);
    expect(
      codes(row({ attendanceIntervals: [{ checkIn: null, checkOut: null }] })),
    ).toEqual(["invalid_times"]);
  });

  test("a time read below the clean threshold is unclear", () => {
    const below = CLEAN_TIME_CONFIDENCE - 0.01;
    for (const fieldConfidence of [
      { name: 1, email: 0, timeIn: below, timeOut: 1 },
      { name: 1, email: 0, timeIn: 1, timeOut: below },
      { name: 1, email: 0, timeIn: 0, timeOut: 1 },
      { name: 1, email: 0, timeIn: 1, timeOut: 0 },
    ]) {
      const triage = triageReviewRow(row({ fieldConfidence }), window);
      expect(triage.bucket).toBe("attention");
      expect(triage.issues).toEqual([
        {
          code: "unclear_time",
          label: "A time was hard to read. Compare it with the photo.",
        },
      ]);
    }
  });

  test("a time read exactly at the threshold is clean", () => {
    expect(
      triageReviewRow(
        row({
          fieldConfidence: {
            name: 1,
            email: 0,
            timeIn: CLEAN_TIME_CONFIDENCE,
            timeOut: CLEAN_TIME_CONFIDENCE,
          },
        }),
        window,
      ).bucket,
    ).toBe("clean");
  });

  test("a time with no recorded confidence, such as a typed one, is not unclear", () => {
    expect(
      codes(
        row({
          fieldConfidence: { name: 1, email: 0, timeIn: null, timeOut: null },
        }),
      ),
    ).toEqual([]);
  });

  test("a missing time is reported once, not also as unclear", () => {
    expect(
      codes(
        row({
          attendanceIntervals: [{ checkIn: IN, checkOut: null }],
          fieldConfidence: { name: 1, email: 0, timeIn: 0.5, timeOut: 0.1 },
        }),
      ),
    ).toEqual(["missing_time_out"]);
  });
});

describe("triageReviewRow identity issues", () => {
  const unmatched = {
    matchSignupId: null,
    matchScore: null,
    matchReasons: [],
    hints: null,
  };

  test("an unmatched line with an email is a possible walk-in", () => {
    const triage = triageReviewRow(
      row({ ...unmatched, email: "walk-in@example.test" }),
      window,
    );
    expect(triage.bucket).toBe("attention");
    expect(triage.issues).toEqual([
      {
        code: "no_match",
        label:
          "Not on the signup list. Check the name and email before adding them.",
      },
    ]);
  });

  test("an unmatched line without an email cannot earn hours yet", () => {
    const triage = triageReviewRow(row(unmatched), window);
    expect(triage.issues.map((issue) => issue.code)).toEqual(["no_email"]);
    expect(triage.issues[0].label).toContain("saved without hours");
  });

  test("a line with no name, email or match has an unreadable name", () => {
    expect(
      triageReviewRow(row({ ...unmatched, name: null }), window).issues,
    ).toEqual([{ code: "unclear_name", label: "The name could not be read." }]);
  });

  test("a close but inexact match is weak", () => {
    for (const weak of [
      { matchScore: 0.85, matchReasons: ["swapped_name"] },
      { matchScore: 0.72, matchReasons: ["name_similarity"] },
      { matchScore: null, matchReasons: [] },
    ]) {
      const triage = triageReviewRow(row({ hints: null, ...weak }), window);
      expect(triage.bucket).toBe("attention");
      expect(triage.issues).toEqual([
        {
          code: "weak_match",
          label:
            "The name is a close match, not an exact one. Check who this is.",
        },
      ]);
    }
  });

  test("an exact match on a poorly read name is weak", () => {
    const exact = {
      hints: null,
      matchScore: 0.9,
      matchReasons: ["exact_name"],
    };
    expect(
      codes(
        row({
          ...exact,
          fieldConfidence: {
            name: CLEAN_NAME_CONFIDENCE - 0.01,
            email: 0,
            timeIn: 1,
            timeOut: 1,
          },
        }),
      ),
    ).toEqual(["weak_match"]);
    expect(
      codes(
        row({
          ...exact,
          fieldConfidence: {
            name: CLEAN_NAME_CONFIDENCE,
            email: 0,
            timeIn: 1,
            timeOut: 1,
          },
        }),
      ),
    ).toEqual([]);
  });

  test("a printed-roster match is strong whichever way it was recorded", () => {
    const doubtful = { name: 0.2, email: 0, timeIn: 1, timeOut: 1 };
    expect(
      codes(
        row({
          fieldConfidence: doubtful,
          matchScore: null,
          matchReasons: [],
          hints: {
            printedRoster: true,
            meridiemAssumed: false,
            otherSession: false,
          },
        }),
      ),
    ).toEqual([]);
    expect(
      codes(
        row({
          fieldConfidence: doubtful,
          matchScore: null,
          matchReasons: ["printed_roster"],
          hints: null,
        }),
      ),
    ).toEqual([]);
  });

  test("a printed name and email conflict survives edits until the organizer verifies the identity", () => {
    const conflicted = row({
      matchReasons: ["exact_email", "printed_contact_conflict"],
      hints: null,
      matchScore: 1,
      outcomeDetail: null,
      decision: "include",
      identityConfirmed: false,
    });
    const triage = triageReviewRow(conflicted, window);
    expect(triage.bucket).toBe("attention");
    expect(triage.issues.map((issue) => issue.code)).toEqual([
      "printed_contact_conflict",
    ]);
    expect(
      triageReviewRow(
        { ...conflicted, reviewAcknowledged: true, identityConfirmed: true },
        window,
      ).bucket,
    ).toBe("confirmed");
  });

  test("two people sharing the name is one issue, not also a weak match", () => {
    const triage = triageReviewRow(
      row({
        hints: null,
        matchScore: 0.9,
        matchReasons: ["exact_name"],
        outcomeDetail: "ambiguous_name_match",
        decision: "pending",
      }),
      window,
    );
    expect(triage.bucket).toBe("attention");
    expect(triage.issues).toEqual([
      {
        code: "ambiguous_match",
        label:
          "More than one person on the list has this name. Pick the right one.",
      },
    ]);
  });

  test("a repeated person names the other line through the rowLabel callback", () => {
    const duplicate = row({
      outcomeDetail: "duplicate_of_row_3",
      decision: "pending",
    });
    expect(
      triageReviewRow(duplicate, window, (number) => `#${number + 10}`).issues,
    ).toEqual([
      {
        code: "duplicate",
        label: "Looks like the same person as #13. Combine them or skip one.",
      },
    ]);
    // Without a callback the other line is named by its review number.
    expect(triageReviewRow(duplicate, window).issues[0].label).toBe(
      "Looks like the same person as row 3. Combine them or skip one.",
    );
  });

  test("a duplicate still reports who the line could not be matched to", () => {
    expect(
      codes(row({ ...unmatched, outcomeDetail: "duplicate_of_row_1" })),
    ).toEqual(["duplicate", "no_email"]);
  });

  test("an unmatched printed reference asks who this is", () => {
    const triage = triageReviewRow(
      row({ outcomeDetail: "printed_reference_needs_review" }),
      window,
    );
    expect(triage.issues).toEqual([
      {
        code: "weak_match",
        label: "The printed reference could not be matched. Check who this is.",
      },
    ]);
  });

  test("a page printed for another session is flagged on every line", () => {
    const triage = triageReviewRow(
      row({
        hints: {
          printedRoster: false,
          meridiemAssumed: false,
          otherSession: true,
        },
        matchScore: 0.9,
        matchReasons: ["exact_name"],
      }),
      window,
    );
    expect(triage.bucket).toBe("attention");
    expect(triage.issues).toEqual([
      {
        code: "other_session",
        label: "This page was printed for a different session.",
      },
    ]);
  });

  test("several problems are all listed for the organizer", () => {
    expect(
      codes(
        row({
          ...unmatched,
          email: "walk-in@example.test",
          hints: {
            printedRoster: false,
            meridiemAssumed: false,
            otherSession: true,
          },
          attendanceIntervals: [{ checkIn: IN, checkOut: null }],
        }),
      ),
    ).toEqual(["other_session", "missing_time_out", "no_match"]);
  });
});

describe("triageReviewRow other issues", () => {
  test("an otherwise clean line that is not selected says so", () => {
    const triage = triageReviewRow(row({ decision: "pending" }), window);
    expect(triage.bucket).toBe("attention");
    expect(triage.issues).toEqual([
      { code: "not_included", label: "Not selected to be saved yet." },
    ]);
  });

  test("a line that failed to save shows why and stays reviewable", () => {
    const triage = triageReviewRow(
      row({
        outcome: "failed",
        outcomeDetail: "slot_full",
        reviewAcknowledged: false,
      }),
      window,
    );
    expect(triage.bucket).toBe("attention");
    expect(triage.issues).toEqual([
      {
        code: "save_failed",
        label:
          "Could not be saved. The slot is full. Return to review and approve the capacity override if appropriate.",
      },
    ]);
  });
});

describe("triageReviewRow needsReason", () => {
  const early = [{ checkIn: "2020-09-18T08:30:00.000Z", checkOut: OUT }];
  const late = [{ checkIn: IN, checkOut: "2020-09-18T12:20:00.000Z" }];

  test("times outside the session need a reason before they are confirmed", () => {
    for (const attendanceIntervals of [early, late]) {
      const triage = triageReviewRow(row({ attendanceIntervals }), window);
      expect(triage.needsReason).toBe(true);
      // Still clean: the reason is collected when the organizer confirms.
      expect(triage.bucket).toBe("clean");
    }
  });

  test("a recorded reason satisfies the requirement", () => {
    expect(
      triageReviewRow(
        row({
          attendanceIntervals: early,
          timeExceptionReason: "Arrived early for setup",
        }),
        window,
      ).needsReason,
    ).toBe(false);
    expect(
      triageReviewRow(
        row({ attendanceIntervals: early, timeExceptionReason: "   " }),
        window,
      ).needsReason,
    ).toBe(true);
  });

  test("times inside the session, or no known session, need no reason", () => {
    expect(triageReviewRow(row(), window).needsReason).toBe(false);
    expect(
      triageReviewRow(row({ attendanceIntervals: early }), null).needsReason,
    ).toBe(false);
  });

  test("an acknowledged line outside the session is not confirmed without a reason", () => {
    const reviewed = {
      attendanceIntervals: late,
      reviewAcknowledged: true,
      identityConfirmed: true,
    };
    expect(triageReviewRow(row(reviewed), window)).toMatchObject({
      bucket: "clean",
      needsReason: true,
    });
    expect(
      triageReviewRow(
        row({ ...reviewed, timeExceptionReason: "Stayed to clean up" }),
        window,
      ),
    ).toMatchObject({ bucket: "confirmed", needsReason: false });
  });
});

describe("sessionEndPatch", () => {
  const end = new Date(window.endsAt).toISOString();

  test("ends a lone unfinished visit at the session's end", () => {
    expect(
      sessionEndPatch(
        { attendanceIntervals: [{ checkIn: IN, checkOut: null }] },
        window,
      ),
    ).toEqual({
      attendanceIntervals: [{ checkIn: IN, checkOut: end }],
      checkOutTime: end,
    });
  });

  test("keeps the written time in, even before the session", () => {
    const early = "2020-09-18T08:10:00.000Z";
    expect(
      sessionEndPatch(
        { attendanceIntervals: [{ checkIn: early, checkOut: null }] },
        window,
      )?.attendanceIntervals,
    ).toEqual([{ checkIn: early, checkOut: end }]);
  });

  test("changes nothing when the visit is complete or has no time in", () => {
    expect(
      sessionEndPatch(
        { attendanceIntervals: [{ checkIn: IN, checkOut: OUT }] },
        window,
      ),
    ).toBeNull();
    expect(
      sessionEndPatch(
        { attendanceIntervals: [{ checkIn: null, checkOut: null }] },
        window,
      ),
    ).toBeNull();
    expect(
      sessionEndPatch(
        { attendanceIntervals: [{ checkIn: null, checkOut: OUT }] },
        window,
      ),
    ).toBeNull();
  });

  test("never guesses across several visits or without a session", () => {
    expect(
      sessionEndPatch(
        {
          attendanceIntervals: [
            { checkIn: IN, checkOut: "2020-09-18T10:00:00.000Z" },
            { checkIn: "2020-09-18T10:30:00.000Z", checkOut: null },
          ],
        },
        window,
      ),
    ).toBeNull();
    expect(sessionEndPatch({ attendanceIntervals: [] }, window)).toBeNull();
    expect(
      sessionEndPatch(
        { attendanceIntervals: [{ checkIn: IN, checkOut: null }] },
        null,
      ),
    ).toBeNull();
  });

  test("refuses an arrival at or after the session's end", () => {
    for (const checkIn of [end, "2020-09-18T12:30:00.000Z"])
      expect(
        sessionEndPatch(
          { attendanceIntervals: [{ checkIn, checkOut: null }] },
          window,
        ),
      ).toBeNull();
  });

  test("the patched line becomes countable", () => {
    const unfinished = row({
      fieldConfidence: { name: 1, email: 0, timeIn: 1, timeOut: null },
      attendanceIntervals: [{ checkIn: IN, checkOut: null }],
    });
    const patch = sessionEndPatch(unfinished, window)!;
    const triage = triageReviewRow(
      { ...unfinished, attendanceIntervals: patch.attendanceIntervals },
      window,
    );
    expect(triage).toMatchObject({
      bucket: "clean",
      minutes: 175,
      missingTimeOut: false,
      needsReason: false,
    });
  });
});

describe("formatMinutes", () => {
  test("formats durations for the review list", () => {
    expect(formatMinutes(null)).toBe("—");
    expect(formatMinutes(0)).toBe("0m");
    expect(formatMinutes(45)).toBe("45m");
    expect(formatMinutes(60)).toBe("1h");
    expect(formatMinutes(120)).toBe("2h");
    expect(formatMinutes(135)).toBe("2h 15m");
  });
});

describe("sessionTrimPatch", () => {
  const window = {
    startsAt: Date.parse("2026-11-29T17:00:00Z"),
    endsAt: Date.parse("2026-11-29T20:00:00Z"),
  };
  const visits = (...pairs: Array<[string | null, string | null]>) => ({
    attendanceIntervals: pairs.map(([checkIn, checkOut]) => ({
      checkIn,
      checkOut,
    })),
  });

  test("limits an early arrival and a late departure to the session", () => {
    expect(
      sessionTrimPatch(
        visits(["2026-11-29T16:40:00.000Z", "2026-11-29T20:30:00.000Z"]),
        window,
      ),
    ).toEqual({
      attendanceIntervals: [
        {
          checkIn: "2026-11-29T17:00:00.000Z",
          checkOut: "2026-11-29T20:00:00.000Z",
        },
      ],
    });
  });

  test("keeps times that were already inside exactly as written", () => {
    const written = "2026-11-29T18:10:00+00:00";
    const patch = sessionTrimPatch(
      visits([written, "2026-11-29T20:15:00.000Z"]),
      window,
    );
    expect(patch?.attendanceIntervals[0].checkIn).toBe(written);
  });

  test("drops a visit that falls wholly outside but keeps the rest", () => {
    expect(
      sessionTrimPatch(
        visits(
          ["2026-11-29T16:00:00.000Z", "2026-11-29T16:50:00.000Z"],
          ["2026-11-29T17:30:00.000Z", "2026-11-29T19:00:00.000Z"],
        ),
        window,
      ),
    ).toEqual({
      attendanceIntervals: [
        {
          checkIn: "2026-11-29T17:30:00.000Z",
          checkOut: "2026-11-29T19:00:00.000Z",
        },
      ],
    });
  });

  test("returns nothing when there is nothing to trim or nothing left", () => {
    // Already inside.
    expect(
      sessionTrimPatch(
        visits(["2026-11-29T17:05:00.000Z", "2026-11-29T19:00:00.000Z"]),
        window,
      ),
    ).toBeNull();
    // Only after the session ended.
    expect(
      sessionTrimPatch(
        visits(["2026-11-29T20:10:00.000Z", "2026-11-29T21:00:00.000Z"]),
        window,
      ),
    ).toBeNull();
    // Overlaps the session by less than a minute.
    expect(
      sessionTrimPatch(
        visits(["2026-11-29T19:59:30.000Z", "2026-11-29T21:00:00.000Z"]),
        window,
      ),
    ).toBeNull();
    // An unfinished visit is a different problem.
    expect(
      sessionTrimPatch(visits(["2026-11-29T16:40:00.000Z", null]), window),
    ).toBeNull();
    expect(
      sessionTrimPatch(
        visits(["2026-11-29T16:40:00.000Z", "2026-11-29T20:30:00.000Z"]),
        null,
      ),
    ).toBeNull();
  });
});
