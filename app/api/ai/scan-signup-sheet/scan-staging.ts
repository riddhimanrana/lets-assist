import type { getAdminClient } from "@/lib/supabase/admin";
import type {
  PaperScanStoredRow,
  PaperSignupExtraction,
} from "@/lib/ai/paper-signup-schema";
import { resolveAttendanceSheetCode } from "@/lib/attendance/sheet-layout";
import { getScheduleIdAliases } from "@/lib/projects/hours-publish-key";
import {
  MATCH_AUTO_THRESHOLD,
  matchPaperRow,
  nameTokenKey,
  normalizeEmail,
  paperCandidateIdentity,
  type PaperMatchCandidate,
} from "@/lib/projects/paper-signup/matching";
import {
  resolveTranscribedInterval,
  type SlotWindow,
} from "@/lib/projects/paper-signup/normalize";
import type { Project } from "@/types";

type AdminClient = ReturnType<typeof getAdminClient>;

/** Auto-include requires a confidently-read email; below this the reviewer decides. */
const EMAIL_AUTO_INCLUDE_CONFIDENCE = 0.8;
const PRINT_SHEET_LOOKUP_LIMIT = 500;
const PRINT_ROW_PAGE_SIZE = 1000;
const PRINT_ROW_MAX = 6000;

export type StagedRowInsert = {
  attendance_intervals: Array<{
    checkIn: string | null;
    checkOut: string | null;
  }>;
  review_acknowledged: boolean;
  identity_confirmed: boolean;
  batch_id: string;
  project_id: string;
  image_id: string;
  sheet_row_number: number;
  raw_extraction: PaperScanStoredRow;
  overall_confidence: number;
  model_id: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  check_in_time: string | null;
  check_out_time: string | null;
  signature_present: boolean;
  match_kind: string;
  match_signup_id: string | null;
  match_user_id: string | null;
  match_anonymous_id: string | null;
  match_score: number | null;
  match_reasons: string[];
  decision: string;
  outcome_detail: string | null;
};

export type ScanCandidate = PaperMatchCandidate & {
  scheduleId: string | null;
};

export interface PrintedSheetRoster {
  sheetId: string;
  /** False when the page was printed for another session of this project. */
  inSession: boolean;
  /** Name key to the signups printed under that name on this sheet. */
  signupsByName: Map<string, string[]>;
}

/**
 * Looks up the roster snapshot a photographed page was printed from. The code
 * on the page only selects a snapshot inside this project; the caller has
 * already proven the scanner manages the project.
 */
export function createPrintedRosterResolver(
  admin: AdminClient,
  project: Project,
  scheduleId: string,
) {
  const sessionAliases = new Set(getScheduleIdAliases(project, scheduleId));
  let sheets: Promise<Array<{ id: string; schedule_id: string }>> | null = null;
  const rosters = new Map<string, Promise<PrintedSheetRoster>>();

  const loadSheets = async () => {
    const { data, error } = await admin
      .from("project_attendance_print_sheets")
      .select("id, schedule_id")
      .eq("project_id", project.id)
      .order("created_at", { ascending: false })
      .limit(PRINT_SHEET_LOOKUP_LIMIT);
    if (error) throw new Error(`Failed to load printed sheets: ${error.code}`);
    return data ?? [];
  };

  const loadRoster = async (sheet: { id: string; schedule_id: string }) => {
    const signupsByName = new Map<string, string[]>();
    const inSession = sessionAliases.has(sheet.schedule_id);
    if (inSession)
      for (
        let offset = 0;
        offset < PRINT_ROW_MAX;
        offset += PRINT_ROW_PAGE_SIZE
      ) {
        const { data, error } = await admin
          .from("project_attendance_print_rows")
          .select("printed_name, signup_id")
          .eq("project_id", project.id)
          .eq("sheet_id", sheet.id)
          .eq("row_kind", "signup")
          .order("row_number")
          .range(offset, offset + PRINT_ROW_PAGE_SIZE - 1);
        if (error)
          throw new Error(`Failed to load printed rows: ${error.code}`);
        for (const row of data ?? []) {
          if (!row.signup_id) continue;
          const key = nameTokenKey(row.printed_name);
          if (!key) continue;
          signupsByName.set(key, [
            ...(signupsByName.get(key) ?? []),
            row.signup_id,
          ]);
        }
        if (!data || data.length < PRINT_ROW_PAGE_SIZE) break;
      }
    return { sheetId: sheet.id, inSession, signupsByName };
  };

  return async (code: string | null | undefined) => {
    if (!code) return null;
    sheets ??= loadSheets();
    const sheet = resolveAttendanceSheetCode(code, await sheets);
    if (!sheet) return null;
    let roster = rosters.get(sheet.id);
    if (!roster) {
      roster = loadRoster(sheet);
      rosters.set(sheet.id, roster);
    }
    return roster;
  };
}

export interface StagingState {
  rows: StagedRowInsert[];
  seen: Array<{
    sheetRowNumber: number;
    name: string | null;
    email: string | null;
    phone: string | null;
    signupId: string | null;
  }>;
  nextRowNumber: number;
}

export function newStagingState(): StagingState {
  return { rows: [], seen: [], nextRowNumber: 1 };
}

/** A family email can match the printed person first and another volunteer later. */
export function printedEmailConflicts(
  printed: Pick<PaperMatchCandidate, "signupId" | "userId" | "anonymousId">,
  email: string | null,
  candidates: ScanCandidate[],
) {
  return (
    email !== null &&
    candidates.some(
      (other) =>
        normalizeEmail(other.email) === email &&
        paperCandidateIdentity(other) !== paperCandidateIdentity(printed),
    )
  );
}

/** Stage every transcribed line of one photographed page for review. */
export function stageExtractedPage(options: {
  state: StagingState;
  batchId: string;
  projectId: string;
  image: { id: string; sequence: number };
  extraction: PaperSignupExtraction;
  modelId: string | null;
  window: SlotWindow;
  timezone: string;
  /** Session signups first, so a tie keeps the person on this session. */
  candidates: ScanCandidate[];
  printed: PrintedSheetRoster | null;
  /** Name key to this session's current signups, for an unread sheet code. */
  sessionSignupsByName: Map<string, string[]>;
}) {
  const { state, extraction, window, timezone, candidates, printed } = options;
  const candidateBySignup = new Map(
    candidates.flatMap((candidate) =>
      candidate.signupId ? [[candidate.signupId, candidate] as const] : [],
    ),
  );

  for (const row of extraction.rows) {
    const email = normalizeEmail(row.email.value);
    const name = row.name.value?.trim() || null;
    const phone = row.phone.value?.trim() || null;

    const written = row.intervals?.length
      ? row.intervals
      : [{ timeIn: row.timeIn, timeOut: row.timeOut }];
    // A pre-printed name nobody wrote beside is not attendance. The prompt
    // says to skip such lines; this holds when a model returns them anyway.
    if (
      row.namePrinted === true &&
      !email &&
      !row.signaturePresent &&
      written.every(
        (interval) => !interval.timeIn.value && !interval.timeOut.value,
      )
    )
      continue;
    const resolved = written.map((interval) =>
      resolveTranscribedInterval(
        window,
        timezone,
        interval.timeIn.value,
        interval.timeOut.value,
      ),
    );
    const intervals = resolved.map(({ checkIn, checkOut }) => ({
      checkIn,
      checkOut,
    }));

    let match = matchPaperRow({ name, email, phone }, candidates);
    // A typeset name that matches exactly one line of the printed snapshot
    // identifies that signup far more reliably than fuzzy name scoring.
    let printedRoster = false;
    let contactConflict = false;
    // The snapshot the page was printed from is preferred. When glare hides
    // the sheet code, a name the model saw as typeset is checked against the
    // session's current roster instead; it must still match one person only.
    const roster = printed
      ? printed.inSession
        ? printed.signupsByName
        : null
      : row.namePrinted === true
        ? options.sessionSignupsByName
        : null;
    if (roster && name && row.namePrinted !== false) {
      const printedSignups = roster.get(nameTokenKey(name));
      const candidate =
        printedSignups?.length === 1
          ? candidateBySignup.get(printedSignups[0])
          : undefined;
      if (candidate && match.reasons.includes("exact_email"))
        contactConflict = printedEmailConflicts(candidate, email, candidates);
      if (candidate && !contactConflict) {
        printedRoster = true;
        match = {
          kind: "existing_signup",
          signupId: candidate.signupId,
          userId: candidate.userId,
          anonymousId: candidate.anonymousId,
          score: 1,
          reasons: ["printed_roster"],
        };
      }
    }

    // Same person transcribed twice in this batch: flag for the reviewer.
    const duplicateOf = state.seen.find(
      (seen) =>
        (match.signupId && seen.signupId === match.signupId) ||
        (email && seen.email && email === seen.email) ||
        (!printedRoster &&
          matchPaperRow({ name, email: null, phone }, [
            {
              signupId: null,
              userId: null,
              anonymousId: null,
              name: seen.name,
              email: null,
              phone: seen.phone,
            },
          ]).score >= MATCH_AUTO_THRESHOLD),
    );
    state.seen.push({
      sheetRowNumber: state.nextRowNumber,
      name,
      email,
      phone,
      signupId: match.signupId,
    });

    const emailDoubtful =
      email !== null && row.email.confidence < EMAIL_AUTO_INCLUDE_CONFIDENCE;
    const autoInclude =
      !contactConflict &&
      !duplicateOf &&
      !match.ambiguous &&
      !emailDoubtful &&
      (name !== null || email !== null);

    state.rows.push({
      batch_id: options.batchId,
      project_id: options.projectId,
      image_id: options.image.id,
      sheet_row_number: state.nextRowNumber,
      raw_extraction: {
        ...row,
        reviewHints: {
          photoNumber: options.image.sequence + 1,
          pageNumber: extraction.pageNumber ?? null,
          printedRowNumber: row.printedRowNumber ?? null,
          printedRoster,
          meridiemAssumed: resolved.some((entry) => entry.meridiemAssumed),
          otherSession: printed ? !printed.inSession : false,
        },
      },
      overall_confidence: row.rowConfidence,
      model_id: options.modelId,
      name,
      email,
      phone,
      attendance_intervals: intervals,
      review_acknowledged: false,
      identity_confirmed: false,
      check_in_time: intervals[0]?.checkIn ?? null,
      check_out_time: intervals.at(-1)?.checkOut ?? null,
      signature_present: row.signaturePresent,
      match_kind: match.kind,
      match_signup_id: match.signupId,
      match_user_id: match.userId,
      match_anonymous_id: match.anonymousId,
      match_score: match.score > 0 ? match.score : null,
      match_reasons: contactConflict
        ? [...match.reasons, "printed_contact_conflict"]
        : match.reasons,
      decision: autoInclude ? "include" : "pending",
      // Two people who share a name are not a repeated line; say so first.
      outcome_detail: match.ambiguous
        ? "ambiguous_name_match"
        : duplicateOf
          ? `duplicate_of_row_${duplicateOf.sheetRowNumber}`
          : null,
    });
    state.nextRowNumber += 1;
  }
}

/** Index one session's signups by order-independent name key. */
export function indexSessionSignups(
  candidates: ScanCandidate[],
  sessionAliases: ReadonlySet<string>,
) {
  const byName = new Map<string, string[]>();
  for (const candidate of candidates) {
    if (!candidate.signupId || !sessionAliases.has(candidate.scheduleId ?? ""))
      continue;
    const key = nameTokenKey(candidate.name);
    if (key) byName.set(key, [...(byName.get(key) ?? []), candidate.signupId]);
  }
  return byName;
}
