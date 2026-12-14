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
  "62367856f4f66cb5a48f307b82eba8b3ec3506995416ab3c612c8ddf9a620cad";
const files = [
  "20261209195215_organization_event_outreach.sql",
  "20261213223000_hold_outside_schedule_hours_sessions.sql",
  "20261214095124_organization_billing_sandbox.sql",
  "20261214100035_admin_queue_snapshot.sql",
  "20261214102151_protect_hours_and_trusted_member_transitions.sql",
];
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
export const release747Receipt = files
  .map((name) => recordedMigration(name, postCutoverDigests[name]))
  .join("\nAND ");
export const release747Head = files.at(-1).slice(0, 14);

export function approved747Tail(cwd, versions, read) {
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
      "The complete 747 migration source differs from the reviewed bytes.",
    );
  return files.map((name) => [name.slice(0, -4), postCutoverDigests[name]]);
}

// Execute under the same locks and in the same transaction as the DDL. A
// catalog mismatch must roll back both the DDL and its migration receipts.
export function release747Guard(versions) {
  const digest = ledgerDigest(versions);
  if (digest !== classifierLedger && digest !== adminQueuesLedger)
    throw new ReleaseCheckError(
      "Release 747 requires the complete 742 or 747 ledger.",
    );
  const catalog = acceptedCatalogQuery("", versions).trim().replace(/;$/u, "");
  return `DO $release_747_check$ BEGIN
    IF (
      (SELECT array_agg(version::text ORDER BY version COLLATE "C") FROM supabase_migrations.schema_migrations)
        = ARRAY[${versions.map((version) => `'${version}'`).join(",")}]::text[]
      AND (${catalog}) = 1
      AND (${applicationRequestWritesOpenQuery})
      AND ${classifierReceipt}
      ${digest === adminQueuesLedger ? `AND ${release747Receipt}` : ""}
    ) IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Release ledger, catalog or migration receipt differs';
    END IF;
  END $release_747_check$;`;
}
