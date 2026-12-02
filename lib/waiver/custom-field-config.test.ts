import { describe, expect, test } from "bun:test";
import {
  createRectFromCenter,
  ensureRectMeetsFieldMinimums,
} from "./custom-field-config";

import {
  mapCustomPlacementsForDb,
  mapDetectedFieldsForDb,
} from "./map-definition-input";

describe("AI placement minimum sizes", () => {
  test("a short detected box widens to the right, keeping its left edge off the label", () => {
    // "Phone:" label ends near x=433; the AI box starts on the line at 439.
    const rect = ensureRectMeetsFieldMinimums(
      { x: 439, y: 504, width: 64, height: 14 },
      "phone",
    );
    expect(rect.x).toBe(439);
    expect(rect.width).toBe(110);
    expect(rect.height).toBe(24);
    expect(rect.y + rect.height / 2).toBe(511);
  });

  test("a date box keeps its left edge too", () => {
    const rect = ensureRectMeetsFieldMinimums(
      { x: 450, y: 400, width: 52, height: 14 },
      "date",
    );
    expect(rect.x).toBe(450);
    expect(rect.width).toBeGreaterThanOrEqual(86);
  });

  test("a printed checkbox keeps its mark centred on the box", () => {
    const rect = ensureRectMeetsFieldMinimums(
      { x: 56, y: 468, width: 11, height: 11 },
      "checkbox",
    );
    expect(rect.x + rect.width / 2).toBe(61.5);
    expect(rect.y + rect.height / 2).toBe(473.5);
    expect(rect.width).toBe(28);
  });

  test("a guardian signature below a printed name fits both before and after saving", () => {
    const printedName = ensureRectMeetsFieldMinimums(
      { x: 205, y: 430, width: 216, height: 18 },
      "name",
    );
    const signature = { x: 205, y: 400, width: 150, height: 18 };
    const field = {
      fieldKey: "guardian-signature",
      fieldType: "signature",
      pageIndex: 0,
      rect: ensureRectMeetsFieldMinimums(signature, "signature"),
    };
    for (const rect of [
      field.rect,
      mapCustomPlacementsForDb("test", [field])[0].rect,
      mapDetectedFieldsForDb("test", [field])[0].rect,
    ]) {
      expect(rect).toEqual(signature);
      expect(rect.y + rect.height).toBeLessThan(printedName.y);
    }
    expect(createRectFromCenter(200, 200, "signature").height).toBe(50);
  });

  test("boxes that already meet the minimums are unchanged", () => {
    const original = { x: 157, y: 400, width: 240, height: 50 };
    expect(ensureRectMeetsFieldMinimums(original, "signature")).toBe(original);
  });

  test("never returns negative coordinates", () => {
    const rect = ensureRectMeetsFieldMinimums(
      { x: -3, y: 2, width: 10, height: 4 },
      "text",
    );
    expect(rect.x).toBe(0);
    expect(rect.y).toBeGreaterThanOrEqual(0);
  });
});
