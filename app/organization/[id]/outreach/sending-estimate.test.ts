import { expect, test } from "bun:test";
import { estimateSendingCents, parseSendingRate } from "./sending-estimate";

test("an unconfigured rate produces no price; an explicit zero is a valid rate", () => {
  for (const value of [undefined, "", "1.5", "-1", "Infinity", "1e3", "250usd"])
    expect(parseSendingRate(value)).toBeNull();
  expect(parseSendingRate("0")).toBe(0);
  expect(parseSendingRate("125")).toBe(125);
});
test("estimates use the deduplicated recipient count and round once to a cent", () => {
  expect(estimateSendingCents(0, 125)).toBe(0);
  expect(estimateSendingCents(500, 125)).toBe(63);
  expect(estimateSendingCents(1000, 125)).toBe(125);
});
