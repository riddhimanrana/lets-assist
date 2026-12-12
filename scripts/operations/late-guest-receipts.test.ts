import { describe, expect, test } from "bun:test";
import {
  reviewedLeaves,
  withinRecoveryWindow,
  receiptCutoff,
} from "../../lib/projects/late-guest-receipt";
import { dispatch, preview } from "./late-guest-receipts";

const a = {
  id: "guest-a",
  signup: "slot-a",
  address: "a@example.test",
  token: "fictional-token-a",
};
const b = {
  id: "guest-b",
  signup: "slot-b",
  address: "b@example.test",
  token: "fictional-token-b",
};
const rows = [a, b];
const accepted = {
  outcome: "accepted",
  transport: "resend",
  messageId: "fictional-receipt",
};

describe("manual guest receipt queue", () => {
  test("forged and duplicate recipient proofs are denied and the send window expires", () => {
    expect(reviewedLeaves(Array(5).fill("a".repeat(64)))).toBe(false);
    expect(
      reviewedLeaves(["a", "b", "c", "d", "e"].map((c) => c.repeat(64))),
    ).toBe(false);
    const start = Date.parse(receiptCutoff);
    expect(withinRecoveryWindow(start - 1)).toBe(false);
    expect(withinRecoveryWindow(start)).toBe(true);
    expect(withinRecoveryWindow(start + 23 * 60 * 60 * 1000)).toBe(false);
  });
  test("approves a stable recipient set and rejects duplicates or an empty set", () => {
    expect(preview(rows)).toBe(preview([b, a]));
    expect(() => preview([a, { ...b, address: a.address }])).toThrow();
    expect(() => preview([])).toThrow();
    expect(preview([{ ...a, address: "changed@example.test" }, b])).not.toBe(
      preview(rows),
    );
  });
  test("revalidates eligibility per guest and records a claim before sending", async () => {
    let reads = 0;
    const events: string[] = [];
    await expect(
      dispatch(
        preview(rows),
        async () => (++reads === 3 ? [a] : rows),
        async (g) => {
          expect(events.at(-1)).toStartWith("claimed ");
          events.push(g.id);
          return accepted;
        },
        (e) => events.push(e),
      ),
    ).rejects.toThrow("preview changed");
    expect(events.filter((e) => e === "guest-a")).toHaveLength(1);
    expect(events).not.toContain("guest-b");
    expect(events.filter((e) => e.startsWith("accepted "))).toHaveLength(1);
  });
  test("an ambiguous or wrong transport outcome stops the batch", async () => {
    for (const result of [
      { outcome: "unknown_outcome" },
      { ...accepted, transport: "mailpit" },
    ]) {
      let requests = 0;
      const records: string[] = [];
      await expect(
        dispatch(
          preview(rows),
          async () => rows,
          async () => {
            requests++;
            return result;
          },
          (e) => records.push(e),
        ),
      ).rejects.toThrow("Reconcile");
      expect(requests).toBe(1);
      expect(records.at(-1)).toStartWith("unsettled ");
    }
  });
});
