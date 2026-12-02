import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The fixture replaces React hooks and the review Server Actions, so each
// scenario runs in its own process and cannot leak those mocks elsewhere.
for (const [scenario, description] of [
  [
    "triage",
    "lines are sorted into buckets and the list opens on those that need a look",
  ],
  [
    "confirm-clean",
    "clean lines are confirmed together only after the dialog, with a reason for times outside the session, then saved",
  ],
  [
    "confirm-trim",
    "lines outside the session can be trimmed to the scheduled time instead of kept with a reason",
  ],
  [
    "bulk-chunks",
    "bulk confirmation is sent in chunks, reports conflicts, and stops on a refused request",
  ],
  [
    "interrupted-bulk",
    "interrupted requests retain acknowledged counts and a failed reload releases the controls",
  ],
  [
    "fill-time-out",
    "missing times out are set to the session end only by explicit choice and are not confirmed by it",
  ],
  [
    "skip",
    "unsaved attendance can be skipped and restored with its expected revision while saved attendance cannot be excluded",
  ],
  [
    "reconciled",
    "a reconciled reference is clearly recorded and cannot reopen ordinary review",
  ],
  [
    "failed-award",
    "a legacy award failure stays editable and explains how other rows can still save",
  ],
  ["combined", "combined sources keep discard available before saving"],
  ["combined-saved", "combined sources keep discard disabled after saving"],
  ["committed", "saved batches cannot add walk-ins and keep refresh available"],
  [
    "pages",
    "the review names photos to check and tells the coordinator how to recover missing rows",
  ],
  [
    "commit-all",
    "saving every confirmed line finishes the review and carries the capacity override",
  ],
  [
    "commit-roster-only",
    "saving a walk-in without hours still finishes the review",
  ],
]) {
  test(
    description,
    () => {
      const result = spawnSync(
        process.execPath,
        [
          fileURLToPath(
            new URL("./ReviewTable.behavior.fixture.ts", import.meta.url),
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
