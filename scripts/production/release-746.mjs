import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { acceptedCatalogQuery } from "./app-release-catalog.mjs";
import { ReleaseCheckError } from "./app-release-checks.mjs";
import {
  classifierLedger,
  classifierReceipt,
  recordedMigration,
} from "./hours-classifier-catalog.mjs";
import { ledgerDigest } from "./final-schema-manifest.mjs";
import { adminQueuesLedger } from "./organization-access-catalog.mjs";
import { postCutoverDigests } from "./post-cutover-digests.mjs";
import { applicationRequestWritesOpenQuery } from "./request-write-fence.mjs";

// An approval is an exact source tree and two exact catalog states. A new
// checksum appended by ci:pins cannot authorize a new target or partial apply.
const sourceSha256 =
  "73309a3c999bb2544e765d7386a99cba1ebf0871cbe788cc925c37b85eaadc61";
const files = [
  "20261209195215_organization_event_outreach.sql",
  "20261213223000_hold_outside_schedule_hours_sessions.sql",
  "20261214095124_organization_billing_sandbox.sql",
  "20261214100035_admin_queue_snapshot.sql",
];
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
export const release746Receipt = files
  .map((name) => recordedMigration(name, postCutoverDigests[name]))
  .join("\nAND ");
export const release746Head = files.at(-1).slice(0, 14);

export function approved746Tail(cwd, versions, read) {
  if (ledgerDigest(versions) !== adminQueuesLedger) return null;
  const directory = resolve(cwd, "supabase/migrations");
  const names = readdirSync(directory)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const hashes = names.map((name) => [
    name,
    sha256(read(resolve(directory, name))),
  ]);
  if (
    sha256(JSON.stringify(hashes)) !== sourceSha256 ||
    ledgerDigest(versions.slice(0, -files.length)) !== classifierLedger
  )
    throw new ReleaseCheckError(
      "The complete 746 migration source differs from the reviewed bytes.",
    );
  return files.map((name) => [name.slice(0, -4), postCutoverDigests[name]]);
}

// Execute under the same locks and in the same transaction as the DDL. A
// catalog mismatch must roll back both the DDL and its migration receipts.
export function release746Guard(versions) {
  const digest = ledgerDigest(versions);
  if (digest !== classifierLedger && digest !== adminQueuesLedger)
    throw new ReleaseCheckError(
      "Release 746 requires the complete 742 or 746 ledger.",
    );
  const catalog = acceptedCatalogQuery("", versions).trim().replace(/;$/u, "");
  return `DO $release_746_check$ BEGIN
    IF (
      (SELECT array_agg(version::text ORDER BY version COLLATE "C") FROM supabase_migrations.schema_migrations)
        = ARRAY[${versions.map((version) => `'${version}'`).join(",")}]::text[]
      AND (${catalog}) = 1
      AND (${applicationRequestWritesOpenQuery})
      AND ${classifierReceipt}
      ${digest === adminQueuesLedger ? `AND ${release746Receipt}` : ""}
    ) IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Release ledger, catalog or migration receipt differs';
    END IF;
  END $release_746_check$;`;
}
