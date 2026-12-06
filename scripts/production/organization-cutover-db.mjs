import { ReleaseCheckError } from "./app-release-checks.mjs";
import {
  executeMaintenanceQuery,
  executeReadOnlyQuery,
} from "./maintenance-preflight.mjs";
import {
  acceptanceFunction,
  guardFunction,
  guardOwnershipSql,
  guardRelations,
  installGuardSql,
  releaseMark,
  removeGuardSql,
  sqlLiteral,
} from "./organization-cutover-db-guard.mjs";
import { organizationCutoverSource } from "./organization-cutover-db-source.mjs";

const transitions = new Map([
  ["install", ["clean-740", "guarded-740"]],
  ["apply", ["guarded-740", "guarded-741"]],
  ["reopen", ["guarded-741", "reopened-741"]],
]);
const states = new Set([
  "clean-740",
  "guarded-740",
  "guarded-741",
  "clean-741",
  "reopened-741",
]);
const guardOid = `pg_catalog.to_regprocedure('${guardFunction}')`;
const acceptanceOid = `pg_catalog.to_regprocedure('${acceptanceFunction}')`;
const acceptanceMark = `pg_catalog.obj_description(${acceptanceOid}, 'pg_proc')`;

function checkState(source, releaseId, state) {
  const guarded = state.startsWith("guarded-");
  const target = state.endsWith("-741");
  const count = target ? 741 : 740;
  const { plan } = source;
  const versions = target ? plan.after.versions : plan.before.versions;
  // Compare the entire ledger. Filtering it to repository-owned versions would
  // incorrectly accept an extra provider or manual migration.
  const conditions = [
    `(SELECT array_agg(version::text ORDER BY version COLLATE "C") IS NOT DISTINCT FROM
      ARRAY[${versions.map(sqlLiteral).join(",")}]::text[] FROM supabase_migrations.schema_migrations)`,
    `(${source[count][guarded ? "guarded" : "canonical"]}) = 1`,
    guarded ? guardOwnershipSql(releaseId) : `${guardOid} IS NULL`,
  ];
  if (target) {
    conditions.push(`pg_catalog.has_function_privilege('service_role', ${acceptanceOid}, 'EXECUTE')
      AND NOT pg_catalog.has_function_privilege('authenticated', ${acceptanceOid}, 'EXECUTE')
      AND NOT pg_catalog.has_function_privilege('anon', ${acceptanceOid}, 'EXECUTE')`);
  }
  if (target && state !== "clean-741") {
    conditions.push(
      `${acceptanceMark} = ${releaseMark(releaseId, guarded ? "migrated" : "reopened")}`,
      `EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations
       WHERE version = ${sqlLiteral(plan.migration.version)}
       AND name = ${sqlLiteral(plan.migration.migration.slice(15, -4))}
       AND statements = ARRAY[${sqlLiteral(plan.sql)}]::text[])`,
    );
  } else {
    conditions.push(`${acceptanceMark} IS NULL`);
  }
  return conditions.map((condition) => `(${condition})`).join("\nAND ");
}

const sessionSettings = `SET LOCAL search_path TO public, extensions;
SET LOCAL standard_conforming_strings = on;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '45s';
SET LOCAL idle_in_transaction_session_timeout = '30s';`;

function inspectionSql(source, releaseId) {
  const report = (state) =>
    `SELECT '${state}' WHERE ${checkState(source, releaseId, state)};`;
  // psql chooses the candidate within a single read-only snapshot. Every
  // branch must independently prove its exact catalog, ledger and ownership.
  return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
${sessionSettings}
SELECT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '20261203224247') AS target,
       ${guardOid} IS NOT NULL AS guarded, ${acceptanceMark} IS NOT NULL AS marked
\\gset
\\if :target
  \\if :guarded
    ${report("guarded-741")}
  \\elif :marked
    ${report("reopened-741")}
  \\else
    ${report("clean-741")}
  \\endif
\\else
  \\if :guarded
    ${report("guarded-740")}
  \\else
    ${report("clean-740")}
  \\endif
\\endif
COMMIT;`;
}

const assertion = (condition) => `DO $verify_organization_cutover$
BEGIN
  IF (${condition}) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Organization cutover state verification failed.';
  END IF;
END;
$verify_organization_cutover$;`;

function mutationSql(operation, source, releaseId) {
  const [before, after] = transitions.get(operation);
  const { plan } = source;
  let mutation;
  if (operation === "install") {
    mutation = installGuardSql(releaseId);
  } else if (operation === "apply") {
    mutation = `${plan.body}
INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
VALUES (${sqlLiteral(plan.migration.version)}, ${sqlLiteral(plan.migration.migration.slice(15, -4))},
        ARRAY[${sqlLiteral(plan.sql)}]::text[]);
COMMENT ON FUNCTION ${acceptanceFunction} IS ${releaseMark(releaseId, "migrated")};`;
  } else {
    mutation = `${removeGuardSql}
COMMENT ON FUNCTION ${acceptanceFunction} IS ${releaseMark(releaseId, "reopened")};`;
  }
  // The existing release advisory locks and ledger lock serialize with the
  // maintenance controller. READ COMMITTED takes the precheck snapshot after
  // these locks, so a competing winner cannot leave this operation a stale view.
  return `\\o /dev/null
BEGIN ISOLATION LEVEL READ COMMITTED;
${sessionSettings}
SELECT pg_catalog.pg_advisory_xact_lock(592042,1);
SELECT pg_catalog.pg_advisory_xact_lock(592043,1);
LOCK TABLE supabase_migrations.schema_migrations IN EXCLUSIVE MODE NOWAIT;
LOCK TABLE ${guardRelations.join(", ")} IN SHARE ROW EXCLUSIVE MODE NOWAIT;
${assertion(checkState(source, releaseId, before))}
${mutation}
${assertion(checkState(source, releaseId, after))}
COMMIT;
\\o
SELECT 'organization-cutover-committed';`;
}

// The release controller supplies a project-bound connection and the SHA-256
// of its immutable release identity after checking current release authority.
// Each repository executor opens a fresh psql session. An injected executor
// must provide the same isolation, ON_ERROR_STOP and unaligned tuple output.
export async function runOrganizationCutoverDb(
  operation,
  { cwd, databaseUrl, releaseId },
  {
    readQuery = executeReadOnlyQuery,
    writeQuery = executeMaintenanceQuery,
  } = {},
) {
  if (operation !== "inspect" && !transitions.has(operation)) {
    throw new ReleaseCheckError(
      "Unknown organization database cutover operation.",
    );
  }
  if (typeof releaseId !== "string" || !/^[0-9a-f]{64}$/u.test(releaseId)) {
    throw new ReleaseCheckError(
      "An immutable organization cutover release digest is required.",
    );
  }
  const source = organizationCutoverSource(cwd);
  const snapshotSql = inspectionSql(source, releaseId);
  async function inspect() {
    const state = await readQuery(databaseUrl, snapshotSql);
    if (!states.has(state))
      throw new ReleaseCheckError(
        "The organization cutover ledger, catalog or release owner differs.",
      );
    return state;
  }
  const state = await inspect();
  if (operation === "inspect") return { state, releaseId };
  const [before, after] = transitions.get(operation);
  if (state === after) return { state, releaseId };
  if (state !== before)
    throw new ReleaseCheckError(
      `Cannot ${operation} the organization cutover from ${state}.`,
    );

  let acknowledged = false;
  try {
    acknowledged =
      (await writeQuery(
        databaseUrl,
        mutationSql(operation, source, releaseId),
      )) === "organization-cutover-committed";
  } catch {
    // The connection may have died before or after COMMIT. Never replay here.
  }
  let observedState;
  try {
    observedState = await inspect();
  } catch {
    // No raw database errors or provider response in the release receipt.
  }
  if (!acknowledged || observedState !== after) {
    const failure = new ReleaseCheckError(
      `Organization cutover ${operation} requires reconciliation. Verified readback: ${observedState ?? "unknown"}.`,
    );
    failure.observedState = observedState;
    throw failure;
  }
  return { state: observedState, releaseId };
}
