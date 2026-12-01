import { z } from "zod";

/**
 * Structured output contract for paper signup sheet extraction.
 *
 * Confidence is tracked per field, not just per row: the review table has to
 * highlight exactly which cell is doubtful, and a row can have a crisp name
 * next to an unreadable email.
 *
 * Times are loose "HH:MM"-ish strings, never timestamps: the model has no
 * reliable notion of the event's date or timezone. The server composes real
 * instants from the resolved slot window (lib/projects/paper-signup/normalize).
 */

export const paperSignupFieldSchema = z.object({
  value: z.string().max(320).nullable(),
  confidence: z.number().min(0).max(1),
});

export const paperSignupRowSchema = z.object({
  sheetRowNumber: z.number().int().min(1),
  /** The line number printed in the "#" column of a Let's Assist sheet. */
  printedRowNumber: z.number().int().min(1).max(9999).nullable().optional(),
  /** True when the name is typeset on the sheet, false when handwritten. */
  namePrinted: z.boolean().optional(),
  sheetReference: z.string().max(80).nullable().optional(),
  rowReference: z.string().max(80).nullable().optional(),
  intervals: z
    .array(
      z.object({
        timeIn: paperSignupFieldSchema,
        timeOut: paperSignupFieldSchema,
      }),
    )
    .max(20)
    .optional(),
  name: paperSignupFieldSchema,
  email: paperSignupFieldSchema,
  phone: paperSignupFieldSchema,
  timeIn: paperSignupFieldSchema,
  timeOut: paperSignupFieldSchema,
  signaturePresent: z.boolean(),
  rowConfidence: z.number().min(0).max(1),
  notes: z.string().max(200).optional(),
});

export const paperSignupExtractionSchema = z.object({
  sheetLegible: z.boolean(),
  /** "Sheet XXXX-XXXX" printed under the QR code of a Let's Assist sheet. */
  sheetCode: z.string().max(40).nullable().optional(),
  /** N from "Page N of M" in the same corner. */
  pageNumber: z.number().int().min(1).max(999).nullable().optional(),
  detectedColumns: z.array(z.string().max(80)).max(12),
  rows: z.array(paperSignupRowSchema).max(60),
});

export type PaperSignupField = z.infer<typeof paperSignupFieldSchema>;
export type PaperSignupRow = z.infer<typeof paperSignupRowSchema>;
export type PaperSignupExtraction = z.infer<typeof paperSignupExtractionSchema>;

/**
 * Facts the server derives while staging a row. They are stored beside the
 * model's untouched output so the reviewer can see why a row was pre-filled.
 * Nothing here is a decision: the organizer still confirms every row.
 */
export interface PaperScanReviewHints {
  /** Photo number within the batch, starting at 1. */
  photoNumber: number;
  /** Page number printed on the sheet, when it could be read. */
  pageNumber: number | null;
  /** Line number printed in the "#" column, when it could be read. */
  printedRowNumber: number | null;
  /** The typeset name matched exactly one person on the printed roster. */
  printedRoster: boolean;
  /** A time had no AM or PM and was placed using the session's hours. */
  meridiemAssumed: boolean;
  /** The page belongs to a sheet printed for a different session. */
  otherSession: boolean;
}

export type PaperScanStoredRow = PaperSignupRow & {
  reviewHints?: PaperScanReviewHints;
};

/** Maximum photos per scan batch (also a CHECK on the batches table). */
export const PAPER_SCAN_MAX_IMAGES = 10;
/**
 * Photos one capture accepts. The browser reads them as consecutive scans of
 * at most PAPER_SCAN_MAX_IMAGES, so no batch exceeds the table's limit.
 */
export const PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE = 30;
/** Maximum staged rows a single batch may commit. */
export const PAPER_SCAN_MAX_ROWS_PER_BATCH = 300;
/** Server-side per-image byte cap (also the bucket file_size_limit). */
export const PAPER_SCAN_MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * Whether a transcription looks doubtful. Scanning no longer changes model on
 * this signal (the stronger model reads first), but the review screen and
 * tests use it to describe a read that deserves a careful look.
 */
export function shouldEscalatePaperScan(
  extraction: PaperSignupExtraction,
): boolean {
  if (!extraction.sheetLegible) return true;
  if (extraction.rows.length === 0) return true;

  const lowConfidenceRows = extraction.rows.filter(
    (row) => row.rowConfidence < 0.7,
  ).length;
  if (lowConfidenceRows / extraction.rows.length > 0.25) return true;

  return extraction.rows.some(
    (row) =>
      row.name.confidence < 0.6 ||
      (row.email.value !== null && row.email.confidence < 0.6),
  );
}
