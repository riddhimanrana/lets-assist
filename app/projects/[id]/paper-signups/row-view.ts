import { readAttendanceIntervals } from "@/lib/projects/paper-signup/intervals";
import type { PaperScanRowView } from "./PaperSignupsClient";

export const REVIEW_ROW_COLUMNS =
  "id, sheet_row_number, image_id, raw_extraction, overall_confidence, name, email, phone, check_in_time, check_out_time, signature_present, match_kind, match_signup_id, match_score, match_reasons, decision, outcome, outcome_detail, attendance_intervals, review_acknowledged, identity_confirmed, time_exception_reason, review_revision, committed_signup_id, project_paper_roster_entries(id)";

export function paperRowView(row: Record<string, unknown>): PaperScanRowView {
  const raw = (row.raw_extraction ?? {}) as Record<
    string,
    { confidence?: number }
  >;
  const confidence = (key: string) => raw[key]?.confidence ?? 0;
  // The top-level times repeat only the first visit. A later visit read with
  // less confidence must still hold the row back from bulk confirmation, so
  // each time column reports the least confident reading on the line.
  const visits = Array.isArray(
    (row.raw_extraction as { intervals?: unknown })?.intervals,
  )
    ? ((row.raw_extraction as { intervals: unknown[] }).intervals as Array<
        Record<string, { value?: unknown; confidence?: unknown } | undefined>
      >)
    : [];
  const timeConfidence = (key: "timeIn" | "timeOut") => {
    const readings = [
      confidence(key),
      ...visits.map((visit) => {
        const field = visit?.[key];
        return field?.value != null && typeof field.confidence === "number"
          ? field.confidence
          : 0;
      }),
    ].filter((value) => value > 0);
    return readings.length > 0 ? Math.min(...readings) : 0;
  };
  const stored = (row.raw_extraction ?? {}) as {
    reviewHints?: Partial<NonNullable<PaperScanRowView["hints"]>>;
  };
  const hints = stored.reviewHints;
  return {
    id: String(row.id),
    sheetRowNumber: Number(row.sheet_row_number),
    imageId: row.image_id as string | null,
    name: row.name as string | null,
    email: row.email as string | null,
    phone: row.phone as string | null,
    checkInTime: row.check_in_time as string | null,
    checkOutTime: row.check_out_time as string | null,
    signaturePresent: Boolean(row.signature_present),
    overallConfidence: Number(row.overall_confidence ?? 0),
    fieldConfidence: {
      name: confidence("name"),
      email: confidence("email"),
      phone: confidence("phone"),
      timeIn: timeConfidence("timeIn"),
      timeOut: timeConfidence("timeOut"),
    },
    matchKind: String(row.match_kind ?? "none"),
    matchSignupId: row.match_signup_id as string | null,
    matchScore: row.match_score == null ? null : Number(row.match_score),
    matchReasons: (row.match_reasons ?? []) as string[],
    decision: row.decision as PaperScanRowView["decision"],
    outcome: String(row.outcome ?? "pending"),
    outcomeDetail: row.outcome_detail as string | null,
    savedAttendance:
      Boolean(row.committed_signup_id) ||
      (Array.isArray(row.project_paper_roster_entries)
        ? row.project_paper_roster_entries.length > 0
        : Boolean(row.project_paper_roster_entries)),
    attendanceIntervals: readAttendanceIntervals(
      row.attendance_intervals,
      row.check_in_time as string | null,
      row.check_out_time as string | null,
    ),
    reviewAcknowledged: Boolean(row.review_acknowledged),
    identityConfirmed: Boolean(row.identity_confirmed),
    timeExceptionReason: row.time_exception_reason as string | null,
    reviewRevision: Number(row.review_revision ?? 0),
    hints: hints
      ? {
          photoNumber:
            typeof hints.photoNumber === "number" ? hints.photoNumber : null,
          pageNumber:
            typeof hints.pageNumber === "number" ? hints.pageNumber : null,
          printedRowNumber:
            typeof hints.printedRowNumber === "number"
              ? hints.printedRowNumber
              : null,
          printedRoster: hints.printedRoster === true,
          meridiemAssumed: hints.meridiemAssumed === true,
          otherSession: hints.otherSession === true,
        }
      : null,
  };
}
