import { describe, expect, test } from "bun:test";
import {
  PAPER_SCAN_MAX_IMAGES,
  PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE,
} from "@/lib/ai/paper-signup-schema";
import { roundPhotoRange, roundsSummary, splitIntoRounds } from "./scan-rounds";

const pages = (count: number) =>
  Array.from({ length: count }, (_, index) => index + 1);

describe("splitIntoRounds", () => {
  test("keeps the order the pages were photographed in", () => {
    expect(splitIntoRounds(pages(25), 10)).toEqual([
      pages(10),
      pages(20).slice(10),
      [21, 22, 23, 24, 25],
    ]);
  });

  test("a capture that fits one scan stays one scan", () => {
    expect(splitIntoRounds(pages(10), 10)).toEqual([pages(10)]);
    expect(splitIntoRounds(pages(1), 10)).toEqual([[1]]);
    expect(splitIntoRounds([], 10)).toEqual([]);
  });

  test("a full capture never makes a scan larger than the database allows", () => {
    const rounds = splitIntoRounds(
      pages(PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE),
      PAPER_SCAN_MAX_IMAGES,
    );
    expect(rounds).toHaveLength(3);
    for (const round of rounds)
      expect(round.length).toBeLessThanOrEqual(PAPER_SCAN_MAX_IMAGES);
    expect(rounds.flat()).toEqual(pages(PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE));
  });

  test("rejects a size that would loop forever", () => {
    expect(() => splitIntoRounds(pages(3), 0)).toThrow(RangeError);
    expect(() => splitIntoRounds(pages(3), 1.5)).toThrow(RangeError);
  });
});

describe("roundPhotoRange", () => {
  test("names the photos a failed scan left unread", () => {
    expect(roundPhotoRange(1, 10, 10)).toBe("photos 11–20");
    expect(roundPhotoRange(2, 10, 5)).toBe("photos 21–25");
    expect(roundPhotoRange(2, 10, 1)).toBe("photo 21");
  });
});

describe("roundsSummary", () => {
  const round = (rowCount: number, imagesProcessed: number) => ({
    rowCount,
    imagesProcessed,
    pagesNeedingReview: [],
  });

  test("one scan reads like it always has", () => {
    expect(roundsSummary([round(2, 2)])).toBe("Read 2 rows from 2 photos.");
    expect(roundsSummary([round(1, 1)])).toBe("Read 1 row from 1 photo.");
  });

  test("several scans say where the others wait", () => {
    expect(roundsSummary([round(250, 10), round(248, 10)])).toBe(
      "Read 498 rows from 20 photos in 2 scans. Review this one first; the other scan is under Unfinished attendance drafts.",
    );
    expect(roundsSummary([round(250, 10), round(248, 10), round(40, 2)])).toBe(
      "Read 538 rows from 22 photos in 3 scans. Review this one first; the other 2 scans are under Unfinished attendance drafts.",
    );
  });
});
