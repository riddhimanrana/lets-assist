import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

for (const [scenario, description] of [
  [
    "signature",
    "extracted signatures are visible and correctable for no-email attendance",
  ],
  ["phone", "extracted phone numbers can be inspected, corrected, and removed"],
  [
    "roster",
    "edited roster rows become ready after renewed review and retain persisted-attendance protection",
  ],
  [
    "reason",
    "editing a time exception clears review until the coordinator confirms it again",
  ],
  [
    "unchanged",
    "saving an unchanged reviewed row retains its approval and identity",
  ],
  [
    "interval",
    "editing an interval still clears review and preserves the exception reason",
  ],
  [
    "scanned-line",
    "a scanned line shows where it is on the paper, why it was pre-filled, and can end at the session end",
  ],
  [
    "manual-line",
    "a hand-added row is titled by its row number and offers session times only when a session is known",
  ],
]) {
  test(
    description,
    () => {
      const result = spawnSync(
        process.execPath,
        [
          fileURLToPath(
            new URL("./ReviewRowEditor.behavior.fixture.ts", import.meta.url),
          ),
          scenario,
        ],
        { encoding: "utf8", timeout: 20000 },
      );
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    },
    25000,
  );
}
