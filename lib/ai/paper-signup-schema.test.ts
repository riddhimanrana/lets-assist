import { describe, expect, test } from "bun:test";

import {
  paperSignupExtractionSchema,
  shouldEscalatePaperScan,
  type PaperSignupExtraction,
  type PaperSignupRow,
} from "./paper-signup-schema";

function row(overrides: Partial<PaperSignupRow> = {}): PaperSignupRow {
  return {
    sheetRowNumber: 1,
    name: { value: "Jane Doe", confidence: 0.95 },
    email: { value: "jane@example.com", confidence: 0.9 },
    phone: { value: null, confidence: 0 },
    timeIn: { value: "9am", confidence: 0.8 },
    timeOut: { value: "12:00", confidence: 0.8 },
    signaturePresent: true,
    rowConfidence: 0.9,
    ...overrides,
  };
}

function extraction(
  overrides: Partial<PaperSignupExtraction> = {},
): PaperSignupExtraction {
  return {
    sheetLegible: true,
    detectedColumns: ["Name", "Email", "Time in", "Time out", "Signature"],
    rows: [row()],
    ...overrides,
  };
}

describe("paperSignupExtractionSchema", () => {
  test("accepts a well-formed payload", () => {
    const parsed = paperSignupExtractionSchema.safeParse(extraction());
    expect(parsed.success).toBe(true);
  });

  test("accepts a null value with confidence 0", () => {
    const parsed = paperSignupExtractionSchema.safeParse(
      extraction({ rows: [row({ email: { value: null, confidence: 0 } })] }),
    );
    expect(parsed.success).toBe(true);
  });

  test("rejects out-of-range confidence", () => {
    const parsed = paperSignupExtractionSchema.safeParse(
      extraction({
        rows: [row({ name: { value: "Jane", confidence: 1.4 } })],
      }),
    );
    expect(parsed.success).toBe(false);
  });

  test("rejects sheetRowNumber below 1", () => {
    const parsed = paperSignupExtractionSchema.safeParse(
      extraction({ rows: [row({ sheetRowNumber: 0 })] }),
    );
    expect(parsed.success).toBe(false);
  });

  test("rejects more than 60 rows per image", () => {
    const rows = Array.from({ length: 61 }, (_, index) =>
      row({ sheetRowNumber: index + 1 }),
    );
    const parsed = paperSignupExtractionSchema.safeParse(extraction({ rows }));
    expect(parsed.success).toBe(false);
  });
});

describe("printed sheet fields", () => {
  test("accepts the sheet code, page number, printed line number and typeset flag", () => {
    const parsed = paperSignupExtractionSchema.safeParse(
      extraction({
        sheetCode: "91C2-05A3",
        pageNumber: 2,
        rows: [row({ printedRowNumber: 31, namePrinted: true })],
      }),
    );
    expect(parsed.success).toBe(true);
    if (!parsed.success) throw new Error("Expected a valid extraction");
    expect(parsed.data.sheetCode).toBe("91C2-05A3");
    expect(parsed.data.pageNumber).toBe(2);
    expect(parsed.data.rows[0].printedRowNumber).toBe(31);
    expect(parsed.data.rows[0].namePrinted).toBe(true);
  });

  test("a sheet without a code, page number or number column is still valid", () => {
    expect(paperSignupExtractionSchema.safeParse(extraction()).success).toBe(
      true,
    );
    const parsed = paperSignupExtractionSchema.safeParse(
      extraction({
        sheetCode: null,
        pageNumber: null,
        rows: [row({ printedRowNumber: null, namePrinted: false })],
      }),
    );
    expect(parsed.success).toBe(true);
  });

  test.each([
    ["a zero page number", { pageNumber: 0 }],
    ["a fractional page number", { pageNumber: 1.5 }],
    ["an implausibly large page number", { pageNumber: 1000 }],
    [
      "a sheet code longer than a printed code could be",
      { sheetCode: "9".repeat(41) },
    ],
  ])("rejects %s", (_label, overrides) => {
    expect(
      paperSignupExtractionSchema.safeParse(
        extraction(overrides as Partial<PaperSignupExtraction>),
      ).success,
    ).toBe(false);
  });

  test.each([
    ["a zero line number", { printedRowNumber: 0 }],
    ["a fractional line number", { printedRowNumber: 2.5 }],
    ["a line number beyond any sheet", { printedRowNumber: 10000 }],
    ["a typeset flag that is not a boolean", { namePrinted: "yes" }],
    ["a typeset flag of null", { namePrinted: null }],
  ])("rejects %s", (_label, overrides) => {
    expect(
      paperSignupExtractionSchema.safeParse(
        extraction({
          rows: [row(overrides as unknown as Partial<PaperSignupRow>)],
        }),
      ).success,
    ).toBe(false);
  });

  test("printed sheet fields do not by themselves make a read doubtful", () => {
    expect(
      shouldEscalatePaperScan(
        extraction({
          sheetCode: "91C2-05A3",
          pageNumber: 1,
          rows: [row({ printedRowNumber: 1, namePrinted: true })],
        }),
      ),
    ).toBe(false);
  });
});

describe("shouldEscalatePaperScan", () => {
  test("does not escalate a clean sheet", () => {
    expect(shouldEscalatePaperScan(extraction())).toBe(false);
  });

  test("escalates an illegible sheet", () => {
    expect(shouldEscalatePaperScan(extraction({ sheetLegible: false }))).toBe(
      true,
    );
  });

  test("escalates when no rows were found", () => {
    expect(shouldEscalatePaperScan(extraction({ rows: [] }))).toBe(true);
  });

  test("escalates when more than a quarter of rows are low confidence", () => {
    const rows = [
      row({ sheetRowNumber: 1, rowConfidence: 0.5 }),
      row({ sheetRowNumber: 2, rowConfidence: 0.6 }),
      row({ sheetRowNumber: 3 }),
      row({ sheetRowNumber: 4 }),
    ];
    expect(shouldEscalatePaperScan(extraction({ rows }))).toBe(true);
  });

  test("does not escalate when exactly a quarter of rows are low confidence", () => {
    const rows = [
      row({ sheetRowNumber: 1, rowConfidence: 0.5 }),
      row({ sheetRowNumber: 2 }),
      row({ sheetRowNumber: 3 }),
      row({ sheetRowNumber: 4 }),
    ];
    expect(shouldEscalatePaperScan(extraction({ rows }))).toBe(false);
  });

  test("escalates on a single low-confidence name", () => {
    const rows = [
      row({ sheetRowNumber: 1, name: { value: "J?", confidence: 0.5 } }),
    ];
    expect(shouldEscalatePaperScan(extraction({ rows }))).toBe(true);
  });

  test("escalates on a low-confidence non-null email", () => {
    const rows = [
      row({
        sheetRowNumber: 1,
        email: { value: "j@ex.com", confidence: 0.4 },
      }),
    ];
    expect(shouldEscalatePaperScan(extraction({ rows }))).toBe(true);
  });

  test("does not escalate on a low-confidence phone alone", () => {
    const rows = [
      row({ sheetRowNumber: 1, phone: { value: "555", confidence: 0.2 } }),
    ];
    expect(shouldEscalatePaperScan(extraction({ rows }))).toBe(false);
  });

  test("does not escalate on a null email with confidence 0", () => {
    const rows = [
      row({ sheetRowNumber: 1, email: { value: null, confidence: 0 } }),
    ];
    expect(shouldEscalatePaperScan(extraction({ rows }))).toBe(false);
  });
});
