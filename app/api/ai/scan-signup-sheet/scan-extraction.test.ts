import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The fixture replaces the AI SDK, so it runs outside this process.
for (const [scenario, description] of [
  [
    "map-in-order",
    "mapInOrder returns results in item order under bounded concurrency",
  ],
  [
    "primary-first",
    "the primary reader's well-formed read is used without a second opinion",
  ],
  ["fallback", "the backup reader is used when the primary reader fails"],
  [
    "invalid-output",
    "output that breaks the extraction contract falls through to the backup",
  ],
  ["both-fail", "a page neither reader can read reports both attempts"],
  ["deadline", "no reader is called once the route budget is spent"],
]) {
  test(
    description,
    () => {
      const result = spawnSync(
        process.execPath,
        [
          fileURLToPath(
            new URL("./scan-extraction.fixture.ts", import.meta.url),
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
