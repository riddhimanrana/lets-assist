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
import {
  activeAdministrationLedger,
  adminQueuesLedger,
  linkedAssetsLedger,
} from "./organization-access-catalog.mjs";
import { postCutoverDigests } from "./post-cutover-digests.mjs";
import { applicationRequestWritesOpenQuery } from "./request-write-fence.mjs";

// An approval is an exact source tree and two exact catalog states. A new
// checksum appended by ci:pins cannot authorize a new target or partial apply.
const files748 = [
  "20261209195215_organization_event_outreach.sql",
  "20261213223000_hold_outside_schedule_hours_sessions.sql",
  "20261214095124_organization_billing_sandbox.sql",
  "20261214100035_admin_queue_snapshot.sql",
  "20261214102151_protect_hours_and_trusted_member_transitions.sql",
  "20261214103631_atomic_moderation_enforcement.sql",
];
const storagePolicyChange = "20261215100108_protect_linked_project_assets.sql";
const files749 = [storagePolicyChange];
const files750 = [
  "20261219022737_preserve_active_organization_administration.sql",
];
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const receiptFor = (files) =>
  files
    .map((name) => recordedMigration(name, postCutoverDigests[name]))
    .join("\nAND ");

export const release748Head = files748.at(-1).slice(0, 14);
export const release748Receipt = receiptFor(files748);
export const release749Head = files749.at(-1).slice(0, 14);
export const release749Receipt = receiptFor(files749);
export const release750Head = files750.at(-1).slice(0, 14);
export const release750Receipt = receiptFor(files750);

const releases = [
  {
    number: 748,
    files: files748,
    target: adminQueuesLedger,
    predecessor: classifierLedger,
    sourceSha256:
      "9bfdd800f591c6411361e13f2a4fbba721108b6c651928d3e8107a6e381adf4a",
  },
  {
    number: 749,
    files: files749,
    target: linkedAssetsLedger,
    predecessor: adminQueuesLedger,
    sourceSha256:
      "7cf946bda942615c84fe2100c59052f8d2b8c8042df8e6b3326869f01dbb6205",
  },
  {
    number: 750,
    files: files750,
    target: activeAdministrationLedger,
    predecessor: linkedAssetsLedger,
    sourceSha256:
      "dd132704df2cd2bc377e55cb2619c36756e7ec8e29af248ac6ca9697f30b70ea",
  },
];

export function reviewedForwardRelease(cwd, versions, read) {
  const digest = ledgerDigest(versions);
  const release = releases.find((item) => item.target === digest);
  if (!release) return null;
  const { files, sourceSha256, predecessor, number } = release;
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
    ledgerDigest(versions.slice(0, -files.length)) !== predecessor
  )
    throw new ReleaseCheckError(
      "The complete " +
        number +
        " migration source differs from the reviewed bytes.",
    );
  return {
    // Policy replacements lock shared relations. Bound the wait and the
    // final scan after the exact predecessor was checked.
    ddlLimits:
      number === 749 || number === 750
        ? "SET LOCAL lock_timeout = '1s';\nSET LOCAL statement_timeout = '5s';"
        : "",
    tail: files.map((name) => [name.slice(0, -4), postCutoverDigests[name]]),
    guard: (ledger) => releaseGuard(release, ledger),
  };
}

// Execute under the same locks and in the same transaction as the DDL. A
// catalog mismatch must roll back both the DDL and its migration receipts.
function releaseGuard({ target, predecessor, number }, versions) {
  const digest = ledgerDigest(versions);
  if (digest !== predecessor && digest !== target)
    throw new ReleaseCheckError(
      "Release " + number + " requires its exact predecessor or target ledger.",
    );
  const catalog = acceptedCatalogQuery("", versions).trim().replace(/;$/u, "");
  return `DO $release_${number}_check$ BEGIN
    IF (
      (SELECT array_agg(version::text ORDER BY version COLLATE "C") FROM supabase_migrations.schema_migrations)
        = ARRAY[${versions.map((version) => `'${version}'`).join(",")}]::text[]
      AND (${catalog}) = 1
      AND (${applicationRequestWritesOpenQuery})
      AND ${classifierReceipt}
      ${versions.includes(release748Head) ? `AND ${release748Receipt}` : ""}
      ${versions.includes(release749Head) ? `AND ${release749Receipt}` : ""}
      ${versions.includes(release750Head) ? `AND ${release750Receipt}` : ""}
    ) IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Release ledger, catalog or migration receipt differs';
    END IF;
  END $release_${number}_check$;`;
}
