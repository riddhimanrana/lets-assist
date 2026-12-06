import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { acceptedCatalogQuery } from "./app-release-catalog.mjs";
import { ReleaseCheckError } from "./app-release-checks.mjs";
import {
  classifierFile,
  classifierLedger,
  classifierReceipt,
  classifierSha256,
  reopenedOrganizationReceipt,
} from "./hours-classifier-catalog.mjs";
import { ledgerDigest } from "./final-schema-manifest.mjs";
import {
  executeMaintenanceQuery,
  executeReadOnlyQuery,
} from "./maintenance-preflight.mjs";
import { migrationDigests } from "./migration-digests.mjs";
import {
  acceptanceFunction,
  releaseMark,
  sqlLiteral,
} from "./organization-cutover-db-guard.mjs";
import { applicationRequestWritesOpenQuery } from "./request-write-fence.mjs";

function sourcePlan(cwd, organizationOwner) {
  if (!/^[a-f0-9]{64}$/u.test(organizationOwner ?? ""))
    throw new ReleaseCheckError(
      "The exact reopened 741 release owner is required.",
    );
  const directory = join(cwd, "supabase/migrations");
  const names = readdirSync(directory)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const versions = names.map((name) => name.slice(0, 14));
  if (
    versions.length !== 742 ||
    names.at(-1) !== classifierFile ||
    ledgerDigest(versions) !== classifierLedger
  )
    throw new ReleaseCheckError(
      "The online classifier requires exactly the canonical 742 source.",
    );
  let sql;
  for (const name of names) {
    const bytes = readFileSync(join(directory, name));
    const hash =
      name === classifierFile ? classifierSha256 : migrationDigests[name];
    if (createHash("sha256").update(bytes).digest("hex") !== hash)
      throw new ReleaseCheckError(
        "The online classifier migration source bytes differ.",
      );
    if (name === classifierFile) sql = bytes.toString("utf8");
  }
  // Only the pinned migration is unframed. Its function DDL, grants and
  // ledger entry must share one commit with the catalog assertions.
  const body = sql
    .replace(/^BEGIN;[ \t]*\r?\n/mu, "")
    .replace(/\s*COMMIT;\s*$/u, "");
  const guard = (list, receipt) => `
    (SELECT array_agg(version::text ORDER BY version COLLATE "C") FROM supabase_migrations.schema_migrations)
        = ARRAY[${list.map(sqlLiteral).join(",")}]::text[]
    AND (${acceptedCatalogQuery("", list).trim().replace(/;$/u, "")}) = 1
    AND (${applicationRequestWritesOpenQuery})
    AND ${receipt}
    AND pg_catalog.obj_description(to_regprocedure('${acceptanceFunction}'), 'pg_proc') = ${releaseMark(organizationOwner, "reopened")}`;
  return {
    before: guard(versions.slice(0, -1), reopenedOrganizationReceipt),
    after: guard(versions, classifierReceipt),
    sql,
    body,
  };
}

const settings = `SET LOCAL search_path = public, extensions;
SET LOCAL standard_conforming_strings = on;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '3s';`;
const assertSql = (condition) => `DO $verify_classifier$ BEGIN
  IF (${condition}) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Classifier ledger, catalog or receipt differs';
  END IF;
END $verify_classifier$;`;

export async function applyHoursClassifier(
  { cwd, databaseUrl, organizationOwner },
  { read = executeReadOnlyQuery, write = executeMaintenanceQuery } = {},
) {
  const plan = sourcePlan(cwd, organizationOwner);
  const version = classifierFile.slice(0, 14);
  // Choose within one read-only snapshot. Both branches verify every ledger
  // version and the entire catalog before reporting an accepted state.
  const inspect = async () => {
    const result = await read(
      databaseUrl,
      `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
${settings}
SELECT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}') AS applied
\\gset
\\if :applied
SELECT '742' WHERE ${plan.after};
\\else
SELECT '741' WHERE ${plan.before};
\\endif
COMMIT;`,
    );
    if (result !== "741" && result !== "742")
      throw new ReleaseCheckError(
        "The Production ledger, catalog or scoped migration receipt differs.",
      );
    return result;
  };
  const current = await inspect();
  if (current === "742")
    return {
      state: "verified-742",
      outcome: "already-applied",
      migrationSha256: classifierSha256,
    };
  let acknowledged = false;
  try {
    // 592042 serializes schema controllers. The ordinary request fence uses
    // 592043 in shared mode. Keep sign-in, membership and worker traffic open.
    const result = await write(
      databaseUrl,
      `\\o /dev/null
BEGIN ISOLATION LEVEL READ COMMITTED;
${settings}
SELECT pg_catalog.pg_advisory_xact_lock(592042,1);
SELECT pg_catalog.pg_advisory_xact_lock_shared(592043,1);
LOCK TABLE supabase_migrations.schema_migrations IN EXCLUSIVE MODE NOWAIT;
${assertSql(plan.before)}
${plan.body}
INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
VALUES ('${version}',${sqlLiteral(classifierFile.slice(15, -4))},ARRAY[${sqlLiteral(plan.sql)}]);
${assertSql(plan.after)}
COMMIT;
\\o
SELECT 'classifier-committed';`,
    );
    acknowledged = result === "classifier-committed";
  } catch {
    // Only a fresh read settles a disconnect. Never resubmit this write.
  }
  const observed = await inspect();
  if (observed !== "742")
    throw new ReleaseCheckError(
      "Classifier migration was not observed committed. Reconcile before a fresh dispatch.",
    );
  return {
    state: "verified-742",
    outcome: acknowledged ? "applied" : "reconciled",
    migrationSha256: classifierSha256,
  };
}
