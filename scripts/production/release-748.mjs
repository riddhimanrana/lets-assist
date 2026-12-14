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
  "c891b32fa8ce0447b9ee7260895e2429e4ea94121ab75b3d7def0e993b6c3d1c";
const files = [
  "20261209195215_organization_event_outreach.sql",
  "20261213223000_hold_outside_schedule_hours_sessions.sql",
  "20261214095124_organization_billing_sandbox.sql",
  "20261214100035_admin_queue_snapshot.sql",
  "20261214102151_protect_hours_and_trusted_member_transitions.sql",
  "20261214103631_atomic_moderation_enforcement.sql",
];
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
export const release748Receipt = files
  .map((name) => recordedMigration(name, postCutoverDigests[name]))
  .join("\nAND ");
export const release748Head = files.at(-1).slice(0, 14);

export function approved748Tail(cwd, versions, read) {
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
      "The complete 748 migration source differs from the reviewed bytes.",
    );
  return files.map((name) => [name.slice(0, -4), postCutoverDigests[name]]);
}

// Execute under the same locks and in the same transaction as the DDL. A
// catalog mismatch must roll back both the DDL and its migration receipts.
export function release748Guard(versions) {
  const digest = ledgerDigest(versions);
  if (digest !== classifierLedger && digest !== adminQueuesLedger)
    throw new ReleaseCheckError(
      "Release 748 requires the complete 742 or 748 ledger.",
    );
  const catalog = acceptedCatalogQuery("", versions).trim().replace(/;$/u, "");
  return `DO $release_748_check$ BEGIN
    IF (
      (SELECT array_agg(version::text ORDER BY version COLLATE "C") FROM supabase_migrations.schema_migrations)
        = ARRAY[${versions.map((version) => `'${version}'`).join(",")}]::text[]
      AND (${catalog}) = 1
      AND (${applicationRequestWritesOpenQuery})
      AND ${classifierReceipt}
      ${digest === adminQueuesLedger ? `AND ${release748Receipt}` : ""}
    ) IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Release ledger, catalog or migration receipt differs';
    END IF;
  END $release_748_check$;`;
}
