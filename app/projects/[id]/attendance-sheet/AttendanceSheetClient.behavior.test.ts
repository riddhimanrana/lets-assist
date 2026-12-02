import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The fixture replaces React hooks and the Server Action, so each scenario
// runs in its own process and cannot leak those mocks into other suites.
for (const [scenario, description] of [
  [
    "retry",
    "a failed preparation keeps its request key until one press prepares and prints",
  ],
  [
    "lost-response",
    "a lost response retries the same request, and layout changes keep the prepared sheet",
  ],
  [
    "roster-change",
    "changing who or what is snapshotted starts a different request and clears the prepared sheet",
  ],
  [
    "sessions",
    "several sessions are chosen explicitly and previewed as separate sheets",
  ],
  [
    "blank",
    "an empty roster defaults to blank sign-in lines and snapshots no walk-in rows",
  ],
  [
    "grouped",
    "a grouping question splits the preview and the prepared sheet into lists",
  ],
  [
    "preview-fit",
    "a preview mounted after picking a session is still shrunk to fit the screen",
  ],
  [
    "not-hydrated",
    "printing stays disabled until the browser has hydrated the page",
  ],
]) {
  test(
    description,
    () => {
      const result = spawnSync(
        process.execPath,
        [
          fileURLToPath(
            new URL(
              "./AttendanceSheetClient.behavior.fixture.ts",
              import.meta.url,
            ),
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
