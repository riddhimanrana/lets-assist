import { describe, expect, test } from "bun:test";

import { partialScanErrors, scanPagesNeedingReview } from "./scan-warnings";

describe("scanPagesNeedingReview", () => {
  test("names each flagged photo once, by its one-based number, in order", () => {
    expect(
      scanPagesNeedingReview([
        "image_3_no_rows",
        "image_0_illegible",
        "image_0_no_rows",
        "image_1_failed",
        "image_9_unreadable",
      ]),
    ).toEqual([1, 2, 4, 10]);
  });

  test("a page the backup reader had to read needs a careful look", () => {
    expect(scanPagesNeedingReview(["image_2_fallback"])).toEqual([3]);
  });

  test("a page printed for another session needs a careful look", () => {
    expect(scanPagesNeedingReview(["image_0_other_session"])).toEqual([1]);
  });

  test("ignores codes it does not know, including the retired escalation code", () => {
    expect(
      scanPagesNeedingReview([
        "image_0_escalated",
        "image_x_failed",
        "image_1_failed_again",
        "extraction_crashed",
        "",
      ]),
    ).toEqual([]);
    expect(scanPagesNeedingReview([])).toEqual([]);
  });
});

describe("partialScanErrors", () => {
  test("stores page problems as one comma-separated field", () => {
    expect(
      partialScanErrors([
        "image_0_fallback",
        "image_1_other_session",
        "image_1_no_rows",
      ]),
    ).toBe("image_0_fallback,image_1_other_session,image_1_no_rows");
  });

  test("round-trips through the stored field", () => {
    const stored = partialScanErrors([
      "image_4_fallback",
      "image_0_other_session",
      "image_0_illegible",
    ]);
    expect(scanPagesNeedingReview(stored!.split(","))).toEqual([1, 5]);
  });

  test("is null when nothing page-level went wrong", () => {
    expect(partialScanErrors([])).toBeNull();
    expect(partialScanErrors(["image_0_escalated", "unknown"])).toBeNull();
  });
});
