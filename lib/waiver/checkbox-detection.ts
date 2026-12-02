import type { PdfTextItem } from "./pdf-text-extract";

/** A drawn shape's bounding box in PDF page space (bottom-left origin). */
export interface PdfBox {
  x: number;
  y: number;
  width: number;
  height: number;
  pageIndex: number;
}

export interface CheckboxCandidate {
  id: string;
  pageIndex: number;
  rect: { x: number; y: number; width: number; height: number };
  /** The consent text printed to the right of the box. */
  label: string;
  source: "drawn_box" | "glyph";
}

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(m: Matrix, n: Matrix): Matrix {
  // Applies m first, then n (PDF `cm` concatenation order).
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

function applyToBox(m: Matrix, [x0, y0, x1, y1]: number[]) {
  const points = [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
}

const MIN_BOX = 6;
const MAX_BOX = 20;

/**
 * Reads small, nearly square paths from a pdf.js operator list. pdf.js 6
 * passes `constructPath` as `[paintOp, pathData, minMax]`, where minMax is the
 * path's bounding box before the current transform.
 */
export function collectSmallBoxes(
  operatorList: { fnArray: ArrayLike<number>; argsArray: unknown[] },
  ops: {
    save: number;
    restore: number;
    transform: number;
    constructPath: number;
  },
  pageIndex: number,
): PdfBox[] {
  const boxes: PdfBox[] = [];
  const stack: Matrix[] = [];
  let ctm: Matrix = IDENTITY;
  for (let i = 0; i < operatorList.fnArray.length; i++) {
    const fn = operatorList.fnArray[i];
    const args = operatorList.argsArray[i] as unknown[] | null;
    if (fn === ops.save) stack.push(ctm);
    else if (fn === ops.restore) ctm = stack.pop() ?? IDENTITY;
    else if (fn === ops.transform && Array.isArray(args) && args.length === 6)
      ctm = multiply(args.map(Number) as Matrix, ctm);
    else if (fn === ops.constructPath && Array.isArray(args)) {
      const minMax = args[2] as ArrayLike<number> | null | undefined;
      if (!minMax || minMax.length !== 4) continue;
      const rect = applyToBox(ctm, Array.from(minMax));
      const ratio = rect.width / Math.max(rect.height, 0.001);
      if (
        rect.width >= MIN_BOX &&
        rect.width <= MAX_BOX &&
        rect.height >= MIN_BOX &&
        rect.height <= MAX_BOX &&
        ratio >= 0.7 &&
        ratio <= 1.4
      )
        boxes.push({ ...rect, pageIndex });
    }
  }
  return boxes;
}

const GLYPH_BOX = /^\s*(?:[☐□❑▢⬜❏]|\[\s?\])\s*/u;

function labelRightOf(
  rect: { x: number; y: number; width: number; height: number },
  items: PdfTextItem[],
): string {
  const centerY = rect.y + rect.height / 2;
  const right = rect.x + rect.width;
  const sameLine = items
    .filter(
      (item) =>
        Math.abs(item.y + item.height / 2 - centerY) <=
          Math.max(6, rect.height) &&
        item.x >= right - 1 &&
        item.x - right <= 40,
    )
    .sort((a, b) => a.x - b.x);
  return sameLine
    .map((item) => item.text.trim())
    .join(" ")
    .trim()
    .slice(0, 80);
}

/**
 * Checkbox candidates from printed glyphs ("☐", "[ ]") and from small drawn
 * squares that have consent text printed immediately to their right.
 */
export function detectCheckboxCandidates(
  textItems: PdfTextItem[],
  boxes: PdfBox[],
): CheckboxCandidate[] {
  const found: CheckboxCandidate[] = [];
  for (const item of textItems) {
    const match = item.text.match(GLYPH_BOX);
    if (!match) continue;
    const size = Math.max(8, Math.min(item.height, 14));
    const rect = { x: item.x, y: item.y, width: size, height: size };
    const rest = item.text.slice(match[0].length).trim();
    const label = (rest || labelRightOf(rect, textItems)).slice(0, 80);
    if (!label) continue;
    found.push({
      id: `checkbox:${item.pageIndex}:${Math.round(item.x)}:${Math.round(item.y)}`,
      pageIndex: item.pageIndex,
      rect,
      label,
      source: "glyph",
    });
  }
  for (const box of boxes) {
    const pageItems = textItems.filter((t) => t.pageIndex === box.pageIndex);
    const label = labelRightOf(box, pageItems);
    if (!label) continue;
    const duplicate = found.some(
      (c) =>
        c.pageIndex === box.pageIndex &&
        Math.abs(c.rect.x - box.x) < 4 &&
        Math.abs(c.rect.y - box.y) < 4,
    );
    if (duplicate) continue;
    found.push({
      id: `checkbox:${box.pageIndex}:${Math.round(box.x)}:${Math.round(box.y)}`,
      pageIndex: box.pageIndex,
      rect: { x: box.x, y: box.y, width: box.width, height: box.height },
      label,
      source: "drawn_box",
    });
  }
  return found;
}
