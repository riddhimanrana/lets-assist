import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

for (const [scenario, description] of [
  [
    "legacy",
    "legacy null-type awards retain credit and offer correction instead of new attendance",
  ],
  ["verified", "canonical awards use credited minutes and offer correction"],
  ["corrected-legacy", "corrected legacy awards show canonical minutes"],
  [
    "self-reported",
    "self-reported certificates do not imply a published platform award",
  ],
  [
    "mixed-legacy",
    "legacy awards do not hide publication for other volunteers",
  ],
  [
    "mixed-verified",
    "verified awards do not hide publication for other volunteers",
  ],
  ["past", "ended sessions can publish completed attendance"],
  ["past-legacy", "an ended legacy session can publish reviewed attendance"],
  ["future", "future sessions explain why publication is disabled"],
  ["missing-window", "unresolvable sessions cannot offer publication"],
  [
    "timezone-label",
    "the timezone label does not imply today's seasonal offset",
  ],
  [
    "roster",
    "long sessions list needs review first, filter by bucket, and page in steps",
  ],
]) {
  test(
    description,
    () => {
      const result = spawnSync(
        process.execPath,
        [
          fileURLToPath(
            new URL("./HoursClient.behavior.fixture.tsx", import.meta.url),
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
