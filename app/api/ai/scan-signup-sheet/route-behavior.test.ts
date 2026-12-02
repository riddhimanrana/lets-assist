import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// How pages are read and tied to printed sheets lives in its own fixture.
const readingScenarios = new Set([
  "fallback",
  "page-order",
  "printed-code",
  "other-session",
]);

// Isolate module mocks from the root suite's other provider and auth tests.
for (const [scenario, description] of [
  [
    "revoked-membership",
    "staff revoked during extraction cannot stage ordinary handwritten rows",
  ],
  [
    "revoked-staff-setting",
    "disabled staff management is checked after extraction",
  ],
  [
    "revoked-project-org",
    "changed project organization is checked after extraction",
  ],
  ["revoked-session", "expired authentication cannot stage extracted rows"],
  [
    "revoked-identity",
    "changed authenticated identity cannot finish another user's scan",
  ],
  [
    "revoked-blank",
    "revoked staff cannot settle even an unreadable extraction",
  ],
  [
    "revoked-before-settlement",
    "revocation after staging cannot advance the batch to review",
  ],
  [
    "large-roster",
    "roster and guest candidates past 1000 rows remain available",
  ],
  [
    "printed-batch",
    "300 printed rows revalidate per write boundary and reuse batched reference lookups",
  ],
  [
    "printed-email-conflict",
    "a validated row reference cannot override a different volunteer’s exact email",
  ],
  [
    "printed-without-candidate",
    "validated printed signup wins independently of fuzzy candidate presence",
  ],
  [
    "extraction-lease",
    "active claims refuse retry and expired claims safely replace partial staging",
  ],
  [
    "blank-sheet",
    "blank sheets fail with a retryable attendance-specific message",
  ],
  [
    "repeated-visits",
    "repeated visits preserve breaks, place bare times from the session hours, and leave implausible times unresolved",
  ],
  [
    "unreadable",
    "unreadable photos fail safely without a second model and retry without reupload",
  ],
  [
    "provider-failure",
    "provider failures try the backup reader once and preserve photos without attendance or credit",
  ],
  [
    "fallback",
    "a page the backup reader had to read is flagged for the coordinator",
  ],
  [
    "page-order",
    "pages are read four at a time by the primary reader and staged in page order",
  ],
  [
    "printed-code",
    "a printed sheet code verifies typeset names against its roster snapshot",
  ],
  [
    "other-session",
    "a sheet printed for another session is flagged and never verified against a roster",
  ],
  [
    "duplicate",
    "duplicate photos require review and reused batches cannot duplicate staging",
  ],
  ["partial-retry", "failed settlement retries replace partial staging"],
  [
    "separate-pages",
    "separate sign-in and sign-out pages retain missing times and original sources",
  ],
  [
    "partial-photo",
    "readable photos reach review while unreadable sources remain with warnings",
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
              readingScenarios.has(scenario)
                ? "./route-reading.fixture.ts"
                : "./route-behavior.fixture.ts",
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
