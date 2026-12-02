import { describe, expect, test } from "bun:test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import {
  collectSmallBoxes,
  detectCheckboxCandidates,
} from "./checkbox-detection";
import { extractPdfTextWithPositions } from "./pdf-text-extract";
import type { PdfTextItem } from "./pdf-text-extract";

const OPS = { save: 10, restore: 11, transform: 12, constructPath: 91 };

function item(text: string, x: number, y: number): PdfTextItem {
  return { text, x, y, width: text.length * 5, height: 10, pageIndex: 0 };
}

describe("collectSmallBoxes", () => {
  test("applies the current transform and keeps only small squares", () => {
    const boxes = collectSmallBoxes(
      {
        fnArray: [10, 12, 91, 91, 11, 91],
        argsArray: [
          null,
          [1, 0, 0, 1, 56, 468],
          [20, [], [0, 0, 11, 11]], // printed checkbox
          [20, [], [0, 0, 380, 0.8]], // signature line
          null,
          [20, [], [100, 100, 200, 160]], // large box after restore
        ],
      },
      OPS,
      0,
    );
    expect(boxes).toEqual([
      { x: 56, y: 468, width: 11, height: 11, pageIndex: 0 },
    ]);
  });

  test("restores the transform after a nested save", () => {
    const boxes = collectSmallBoxes(
      {
        fnArray: [10, 12, 11, 91],
        argsArray: [
          null,
          [1, 0, 0, 1, 300, 300],
          null,
          [20, [], [40, 40, 50, 50]],
        ],
      },
      OPS,
      2,
    );
    expect(boxes).toEqual([
      { x: 40, y: 40, width: 10, height: 10, pageIndex: 2 },
    ]);
  });
});

describe("detectCheckboxCandidates", () => {
  test("labels a drawn box with the consent text to its right", () => {
    const text = [
      item("I give permission for photos of me to be used.", 74, 470),
      item("Phone:", 400, 504),
    ];
    const [candidate] = detectCheckboxCandidates(text, [
      { x: 56, y: 468, width: 11, height: 11, pageIndex: 0 },
    ]);
    expect(candidate).toMatchObject({
      source: "drawn_box",
      label: "I give permission for photos of me to be used.",
      rect: { x: 56, y: 468, width: 11, height: 11 },
    });
  });

  test("finds printed glyph boxes and ignores boxes with no text beside them", () => {
    const found = detectCheckboxCandidates(
      [
        item("[ ] I would like text reminders.", 54, 425),
        item("☐ I consent to photos.", 54, 400),
      ],
      [{ x: 300, y: 100, width: 10, height: 10, pageIndex: 0 }],
    );
    expect(found.map((c) => [c.source, c.label])).toEqual([
      ["glyph", "I would like text reminders."],
      ["glyph", "I consent to photos."],
    ]);
  });

  test("reads a real drawn checkbox from a PDF", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    page.drawRectangle({
      x: 56,
      y: 466,
      width: 11,
      height: 11,
      borderColor: rgb(0, 0, 0),
      borderWidth: 1,
    });
    page.drawText("I give permission for photos of me to be used.", {
      x: 74,
      y: 468,
      size: 10,
      font,
    });
    const result = await extractPdfTextWithPositions(await doc.save());
    expect(result.success).toBe(true);
    const found = detectCheckboxCandidates(
      result.textItems,
      result.boxes ?? [],
    );
    expect(found).toHaveLength(1);
    expect(found[0].label).toBe(
      "I give permission for photos of me to be used.",
    );
    expect(Math.round(found[0].rect.x)).toBe(56);
  });
});
