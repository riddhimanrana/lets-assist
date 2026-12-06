import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  executeMaintenanceQuery,
  executeReadOnlyQuery,
} from "../production/maintenance-preflight.mjs";

const parent = "fotdmeakexgrkronxlof";
const development = "ocbuygudvarsuxijxhau";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;

export const legacySha = "cc209a4d9b47513f8189a83390f3cd6e97f488cf";

export function verifyDispatch(env) {
  assert.equal(env.GITHUB_REPOSITORY, "riddhimanrana/lets-assist");
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(env.GITHUB_REF, "refs/heads/development");
  assert.match(env.GITHUB_SHA, /^[a-f0-9]{40}$/u);
  assert.equal(
    env.CONFIRMATION,
    `rehearse-organization-cutover:${env.GITHUB_SHA}`,
  );
  for (const value of [env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT])
    assert.match(value, /^[1-9]\d{0,19}$/u);
}

export function assertOwner(row, name, created) {
  if (
    !row ||
    row.name !== name ||
    row.parent_project_ref !== parent ||
    !uuid.test(row.id) ||
    !/^[a-z0-9]{20}$/u.test(row.project_ref) ||
    [parent, development].includes(row.project_ref) ||
    row.is_default !== false ||
    row.persistent !== false ||
    row.with_data !== false ||
    row.git_branch ||
    row.pr_number ||
    (created &&
      (created.id !== row.id || created.project_ref !== row.project_ref))
  )
    throw new Error(
      "Supabase did not verify the run-owned, unlinked, schema-only branch.",
    );
  return row;
}

// Only the owner CLI calls Management. The Actions runner receives credentials
// scoped to the freshly created child project and never receives this session.
export function providerCli(args, json = true, execute = execFileSync) {
  const out = execute(
    "supabase",
    [
      "branches",
      ...args,
      "--project-ref",
      parent,
      "--experimental",
      ...(json ? ["--output", "json"] : []),
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 },
  );
  if (!json) return;
  // Pinned CLI 2.120.0 prints this line on create even with --output json.
  // List and get return bare JSON. Reject any other leading or trailing output.
  const banner = "Created preview branch:\n";
  const value =
    args[0] === "create" && out.startsWith(banner)
      ? out.slice(banner.length)
      : out;
  return JSON.parse(value);
}

export async function provisionBranch(
  name,
  record,
  { cli = providerCli, pause = delay } = {},
) {
  assert.ok(
    !cli(["list"]).some((row) => row.name === name),
    "Branch label already exists.",
  );
  // Explicitly decline data cloning and persistence before the provider acts.
  // An explicit name without --git-branch disables automatic Git binding.
  const created = assertOwner(
    cli(["create", name, "--no-with-data", "--no-persistent"]),
    name,
  );
  record(created); // persist the create response before any subsequent lookup
  for (let i = 0; i < 120; i++) {
    const rows = cli(["list"]).filter((row) => row.name === name);
    if (rows.length) {
      assert.equal(rows.length, 1);
      const row = assertOwner(rows[0], name, created);
      if (["MIGRATIONS_FAILED", "FUNCTIONS_FAILED"].includes(row.status))
        throw new Error("Supabase branch provisioning failed.");
      if (
        row.preview_project_status === "ACTIVE_HEALTHY" &&
        ["MIGRATIONS_PASSED", "FUNCTIONS_DEPLOYED"].includes(row.status)
      )
        return row;
    }
    await pause(5000);
  }
  throw new Error("Supabase branch provisioning timed out.");
}

export async function removeOwnedBranch(
  created,
  { cli = providerCli, pause = delay } = {},
) {
  const match = () =>
    cli(["list"]).filter(
      (row) =>
        row.id === created.id ||
        row.name === created.name ||
        row.project_ref === created.project_ref,
    );
  const rows = match();
  if (!rows.length) return;
  assert.equal(rows.length, 1);
  assertOwner(rows[0], created.name, created);
  cli(["delete", created.id], false);
  for (let i = 0; i < 60; i++) {
    const remaining = match();
    if (!remaining.length) return;
    assert.equal(remaining.length, 1);
    assertOwner(remaining[0], created.name, created);
    await pause(3000);
  }
  throw new Error("Supabase did not confirm removal of the recorded branch.");
}

export function validateCredentials(branch, info) {
  if (info.SUPABASE_URL !== `https://${branch.project_ref}.supabase.co`)
    throw new Error("Branch API origin mismatch.");
  const raw = info.POSTGRES_URL || info.POSTGRES_URL_NON_POOLING;
  let db;
  try {
    db = new URL(raw);
  } catch {
    throw new Error("Branch SQL connection is unavailable.");
  }
  const ref = branch.project_ref;
  const direct =
    db.hostname === `db.${ref}.supabase.co` && db.username === "postgres";
  const pooler =
    /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/u.test(db.hostname) &&
    db.username === `postgres.${ref}`;
  if (
    (!direct && !pooler) ||
    !db.password ||
    db.password === "******" ||
    db.protocol !== "postgresql:" ||
    db.pathname !== "/postgres" ||
    db.hash ||
    !["", "5432", "6543"].includes(db.port) ||
    [...db.searchParams.keys()].some(
      (key) => !["sslmode", "pgbouncer", "connect_timeout"].includes(key),
    )
  )
    throw new Error("Supabase SQL route is outside the owned branch.");
  db.port = "5432";
  db.search = "?sslmode=require";
  const publishable = info.SUPABASE_ANON_KEY;
  const service = info.SUPABASE_SERVICE_ROLE_KEY;
  for (const [value, role] of [
    [publishable, "anon"],
    [service, "service_role"],
  ]) {
    let claims;
    try {
      claims = JSON.parse(Buffer.from(value.split(".")[1], "base64url"));
    } catch {
      throw new Error("Branch keys lack a verifiable project binding.");
    }
    if (claims.ref !== ref || claims.role !== role)
      throw new Error("Branch key identity mismatch.");
  }
  return { databaseUrl: db.href, url: info.SUPABASE_URL, publishable, service };
}

export function credentials(branch) {
  const info = providerCli(["get", branch.id]);
  const connection = validateCredentials(branch, info);
  // Discard the signing secret and all unrelated output from the CLI.
  return {
    POSTGRES_URL: connection.databaseUrl,
    SUPABASE_URL: connection.url,
    SUPABASE_ANON_KEY: connection.publishable,
    SUPABASE_SERVICE_ROLE_KEY: connection.service,
  };
}

export function ensureBaseline(databaseUrl, cwd) {
  const migrations = join(cwd, "supabase/migrations");
  const files = readdirSync(migrations)
    .filter((name) => /^\d{14}_.*\.sql$/u.test(name))
    .sort();
  assert.equal(files.length, 741);
  assert.equal(
    files.pop(),
    "20261203224247_require_active_organization_integration_access.sql",
  );
  const read = (sql) => executeReadOnlyQuery(databaseUrl, sql);
  assert.equal(
    read(
      "select not exists(select 1 from auth.users) and not exists(select 1 from storage.objects)",
    ),
    "t",
    "Disposable branch contains user or Storage data.",
  );
  const hasLedger = read(
    "select to_regclass('supabase_migrations.schema_migrations') is not null",
  );
  assert.ok(["t", "f"].includes(hasLedger));
  const history =
    hasLedger === "f"
      ? ""
      : read(
          "select version from supabase_migrations.schema_migrations order by version",
        );
  const versions = history ? history.split("\n") : [];
  assert.deepEqual(
    versions,
    files.slice(0, versions.length).map((name) => name.slice(0, 14)),
    "Expected an exact prefix through 740 on the disposable branch.",
  );
  if (versions.length < files.length) {
    const dir = mkdtempSync(join(tmpdir(), "organization-cutover-prefix-"));
    try {
      const target = join(dir, "supabase/migrations");
      mkdirSync(target, { recursive: true });
      writeFileSync(
        join(dir, "supabase/config.toml"),
        'project_id = "organization-cutover"\n[db]\nmajor_version = 17\n[db.seed]\nenabled = false\n',
      );
      for (const file of files)
        cpSync(join(migrations, file), join(target, file));
      execFileSync(
        "supabase",
        [
          "db",
          "push",
          "--db-url",
          databaseUrl,
          "--workdir",
          dir,
          "--include-all",
          "--yes",
        ],
        { stdio: "pipe", timeout: 1500000, maxBuffer: 4 * 1024 * 1024 },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  assert.equal(
    read(
      "select not exists(select 1 from auth.users) and not exists(select 1 from storage.objects) and not exists(select 1 from public.organizations) and not exists(select 1 from public.projects) and not exists(select 1 from public.organization_sheet_syncs) and not exists(select 1 from public.organization_calendar_syncs)",
    ),
    "t",
    "The rehearsal requires an empty application database.",
  );
}

export function boundQueries(databaseUrl) {
  function bound(fn) {
    return (url, sql) => {
      if (url !== databaseUrl) throw new Error("Database authority changed.");
      return fn(url, sql);
    };
  }
  return {
    readQuery: bound(executeReadOnlyQuery),
    writeQuery: bound(executeMaintenanceQuery),
  };
}
