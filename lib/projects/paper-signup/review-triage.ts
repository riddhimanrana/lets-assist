import {
  inspectAttendanceIntervals,
  type AttendanceInterval,
} from "./intervals";
import {
  describeAttendanceFailure,
  hasPersistedAttendance,
  isAttendanceRowReady,
  isCombinedAttendanceRow,
  isFinalAttendanceRow,
} from "./review-state";

/**
 * Sorts review rows so an organizer with two hundred lines reads the handful
 * that need judgement and confirms the rest together.
 *
 * Triage never decides anything. A "clean" row is one the organizer can
 * reasonably confirm without opening it: the identity came from the printed
 * roster or an exact unique match, and every time was read clearly. The
 * organizer still presses Confirm, and the commit RPC still revalidates.
 */

export type ReviewBucket =
  "attention" | "clean" | "confirmed" | "saved" | "skipped";

export type ReviewIssueCode =
  | "missing_time_out"
  | "missing_time_in"
  | "invalid_times"
  | "unclear_time"
  | "unclear_name"
  | "no_match"
  | "no_email"
  | "weak_match"
  | "printed_contact_conflict"
  | "ambiguous_match"
  | "duplicate"
  | "other_session"
  | "not_included"
  | "save_failed";

export interface ReviewIssue {
  code: ReviewIssueCode;
  label: string;
}

export interface TriageRow {
  outcome: string;
  outcomeDetail: string | null;
  decision: string;
  savedAttendance?: boolean;
  name: string | null;
  email: string | null;
  matchSignupId: string | null;
  matchScore: number | null;
  matchReasons: string[];
  fieldConfidence: {
    name: number;
    email: number;
    timeIn: number | null;
    timeOut: number | null;
  };
  attendanceIntervals: AttendanceInterval[];
  reviewAcknowledged: boolean;
  identityConfirmed: boolean;
  timeExceptionReason: string | null;
  hints?: {
    printedRoster: boolean;
    meridiemAssumed: boolean;
    otherSession: boolean;
  } | null;
}

export interface RowTriage {
  bucket: ReviewBucket;
  issues: ReviewIssue[];
  minutes: number | null;
  /** Times fall outside the session and no reason has been recorded yet. */
  needsReason: boolean;
  /** Exactly one visit with an arrival and no departure. */
  missingTimeOut: boolean;
}

/** Below this the model itself was unsure of a handwritten time. */
export const CLEAN_TIME_CONFIDENCE = 0.92;
export const CLEAN_NAME_CONFIDENCE = 0.85;
/** An exact name or email match; fuzzy similarity is never bulk-confirmed. */
const CLEAN_MATCH_SCORE = 0.9;

type SlotWindow = { startsAt: number; endsAt: number } | null;

function describeDetail(
  detail: string,
  rowLabel: (sheetRowNumber: number) => string,
): ReviewIssue | null {
  const duplicate = /^duplicate_of_row_(\d+)$/.exec(detail);
  if (duplicate)
    return {
      code: "duplicate",
      label: `Looks like the same person as ${rowLabel(Number(duplicate[1]))}. Combine them or skip one.`,
    };
  if (detail === "ambiguous_name_match")
    return {
      code: "ambiguous_match",
      label:
        "More than one person on the list has this name. Pick the right one.",
    };
  if (detail === "printed_reference_needs_review")
    return {
      code: "weak_match",
      label: "The printed reference could not be matched. Check who this is.",
    };
  return null;
}

export function triageReviewRow(
  row: TriageRow,
  window: SlotWindow,
  /** How to name another row in a message; defaults to its review number. */
  rowLabel: (sheetRowNumber: number) => string = (number) => `row ${number}`,
): RowTriage {
  const inspection = inspectAttendanceIntervals(
    row.attendanceIntervals,
    window,
  );
  const needsReason =
    inspection.outsideSession && !row.timeExceptionReason?.trim();
  const only = row.attendanceIntervals.length === 1;
  const missingTimeOut =
    only &&
    Boolean(row.attendanceIntervals[0].checkIn) &&
    !row.attendanceIntervals[0].checkOut;
  const base = {
    minutes: inspection.minutes,
    needsReason,
    missingTimeOut,
  };

  if (
    isCombinedAttendanceRow(row) ||
    (row.decision === "exclude" && !hasPersistedAttendance(row))
  )
    return { ...base, bucket: "skipped", issues: [] };
  if (isFinalAttendanceRow(row) || row.outcome === "roster_only")
    return { ...base, bucket: "saved", issues: [] };
  if (isAttendanceRowReady(row, window))
    return { ...base, bucket: "confirmed", issues: [] };

  const issues: ReviewIssue[] = [];
  if (row.outcome === "failed" && row.outcomeDetail)
    issues.push({
      code: "save_failed",
      label: `Could not be saved. ${describeAttendanceFailure(row.outcomeDetail)}`,
    });
  const flagged = row.outcomeDetail
    ? describeDetail(row.outcomeDetail, rowLabel)
    : null;
  if (flagged) issues.push(flagged);
  if (
    !row.identityConfirmed &&
    row.matchReasons.includes("printed_contact_conflict")
  )
    issues.push({
      code: "printed_contact_conflict",
      label:
        "The email matches someone else on the list. Check the printed name and email against the photo before choosing a signup.",
    });
  if (row.hints?.otherSession)
    issues.push({
      code: "other_session",
      label: "This page was printed for a different session.",
    });

  if (missingTimeOut)
    issues.push({
      code: "missing_time_out",
      label:
        row.fieldConfidence.timeOut == null
          ? "No time out was written."
          : "Check the departure time on the sheet.",
    });
  else if (
    row.attendanceIntervals.some(
      (interval) => !interval.checkIn && interval.checkOut,
    )
  )
    issues.push({
      code: "missing_time_in",
      label:
        row.fieldConfidence.timeIn == null
          ? "No time in was written."
          : "Check the arrival time on the sheet.",
    });
  else if (inspection.problems.length > 0)
    issues.push({ code: "invalid_times", label: inspection.problems[0] });

  const timeConfidences = [
    row.fieldConfidence.timeIn,
    row.fieldConfidence.timeOut,
  ];
  if (
    inspection.problems.length === 0 &&
    timeConfidences.some(
      (confidence) => confidence !== null && confidence < CLEAN_TIME_CONFIDENCE,
    )
  )
    issues.push({
      code: "unclear_time",
      label: "A time was hard to read. Compare it with the photo.",
    });

  const strongIdentity =
    Boolean(row.matchSignupId) &&
    (row.hints?.printedRoster === true ||
      row.matchReasons.includes("printed_roster") ||
      ((row.matchScore ?? 0) >= CLEAN_MATCH_SCORE &&
        row.fieldConfidence.name >= CLEAN_NAME_CONFIDENCE));
  if (!flagged || flagged.code === "duplicate") {
    if (!row.name && !row.email && !row.matchSignupId)
      issues.push({
        code: "unclear_name",
        label: "The name could not be read.",
      });
    else if (!row.matchSignupId)
      issues.push(
        row.email
          ? {
              code: "no_match",
              label:
                "Not on the signup list. Check the name and email before adding them.",
            }
          : {
              code: "no_email",
              label:
                "Not on the signup list and no email. Match them to a signup, add an email, or they are saved without hours.",
            },
      );
    else if (!strongIdentity)
      issues.push({
        code: "weak_match",
        label:
          "The name is a close match, not an exact one. Check who this is.",
      });
  }
  if (issues.length === 0 && row.decision !== "include")
    issues.push({
      code: "not_included",
      label: "Not selected to be saved yet.",
    });

  return {
    ...base,
    bucket: issues.length === 0 ? "clean" : "attention",
    issues,
  };
}

export function formatMinutes(minutes: number | null) {
  if (minutes === null) return "—";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours === 0
    ? `${rest}m`
    : rest === 0
      ? `${hours}h`
      : `${hours}h ${rest}m`;
}

/** The patch that sets a lone missing time out to the session's end. */
export function sessionEndPatch(
  row: Pick<TriageRow, "attendanceIntervals"> &
    Partial<Pick<TriageRow, "fieldConfidence">>,
  window: SlotWindow,
): { attendanceIntervals: AttendanceInterval[]; checkOutTime: string } | null {
  if (
    !window ||
    row.attendanceIntervals.length !== 1 ||
    row.fieldConfidence?.timeOut != null
  )
    return null;
  const [visit] = row.attendanceIntervals;
  if (!visit.checkIn || visit.checkOut) return null;
  if (Date.parse(visit.checkIn) >= window.endsAt) return null;
  const checkOut = new Date(window.endsAt).toISOString();
  return {
    attendanceIntervals: [{ checkIn: visit.checkIn, checkOut }],
    checkOutTime: checkOut,
  };
}

/**
 * The patch that limits every visit to the scheduled session, so nobody is
 * credited for time before it starts or after it ends. Null when the visits
 * already fit, are incomplete, or would leave no time at all inside the
 * session (that line needs a person to look at it instead).
 */
export function sessionTrimPatch(
  row: Pick<TriageRow, "attendanceIntervals">,
  window: SlotWindow,
): { attendanceIntervals: AttendanceInterval[] } | null {
  if (!window || row.attendanceIntervals.length === 0) return null;
  let changed = false;
  const trimmed: AttendanceInterval[] = [];
  for (const visit of row.attendanceIntervals) {
    if (!visit.checkIn || !visit.checkOut) return null;
    const checkIn = Date.parse(visit.checkIn);
    const checkOut = Date.parse(visit.checkOut);
    if (!Number.isFinite(checkIn) || !Number.isFinite(checkOut)) return null;
    const start = Math.max(checkIn, window.startsAt);
    const end = Math.min(checkOut, window.endsAt);
    if (start !== checkIn || end !== checkOut) changed = true;
    // Whole minutes only: a visit trimmed to under a minute counts for nothing.
    if (end - start < 60_000) continue;
    trimmed.push({
      checkIn:
        start === checkIn ? visit.checkIn : new Date(start).toISOString(),
      checkOut: end === checkOut ? visit.checkOut : new Date(end).toISOString(),
    });
  }
  return changed && trimmed.length > 0
    ? { attendanceIntervals: trimmed }
    : null;
}
