// Opt in with ORGANIZATION_CUTOVER_TEST_WORKDIR pointing to an owned,
// disposable, unseeded 740 replay from start-dvhs-csf-isolated-stack.sh.
// This suite commits the transition through 741 in that disposable database.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { historicalReleaseTestFixture } from "./historical-release-test-fixture.mjs";
import test from "node:test";
import { inspectCsfIsolatedWorkDir } from "../local-dev/dv-local-env.mjs";
import { runOrganizationCutoverDb } from "./organization-cutover-db.mjs";

const workDir = process.env.ORGANIZATION_CUTOVER_TEST_WORKDIR;
const releaseId = "a".repeat(64);
const historical = historicalReleaseTestFixture("20261203224247");
process.once("exit", historical.dispose);
const cwd = historical.cwd;

test(
  "committed organization guard, atomic migration and release-owned reopening on PostgreSQL",
  {
    skip: !workDir && "requires a disposable PostgreSQL 740 replay",
  },
  async (t) => {
    const marker = inspectCsfIsolatedWorkDir(workDir);
    const name = "supabase_db_" + marker.projectId;
    const [container] = JSON.parse(
      execFileSync("docker", ["inspect", name], { encoding: "utf8" }),
    );
    assert.equal(
      container.Config.Labels["com.supabase.cli.project"],
      marker.projectId,
    );
    assert.ok(
      container.Mounts.some(
        (mount) =>
          mount.Type === "volume" && mount.Name === marker.databaseVolume,
      ),
    );
    const args = [
      "exec",
      "-i",
      container.Id,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-XqAt",
      "-v",
      "ON_ERROR_STOP=1",
    ];
    const query = (sql) =>
      execFileSync("docker", args, {
        input: "\\set VERBOSITY verbose\n" + sql,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 60_000,
      }).trim();
    const call = (operation, overrides = {}, id = releaseId) =>
      runOrganizationCutoverDb(
        operation,
        { cwd, databaseUrl: null, releaseId: id },
        {
          readQuery: (_, sql) => query(sql),
          writeQuery: (_, sql) => query(sql),
          ...overrides,
        },
      );

    assert.equal((await call("inspect")).state, "clean-740");
    const fixture = readFileSync(
      new URL(
        "./fixtures/organization-membership-hold.test.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const seed =
      /^INSERT INTO auth\.users[\s\S]*?(?=^CREATE FUNCTION pg_temp)/mu.exec(
        fixture,
      );
    assert.ok(seed);
    query("BEGIN;\n" + seed[0] + "\nCOMMIT;");

    const holder = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
    const finished = once(holder, "close");
    const locked = once(createInterface({ input: holder.stdout }), "line");
    holder.stdin.write(
      "BEGIN; SET LOCAL idle_in_transaction_session_timeout='20s'; UPDATE public.organization_members SET status=status WHERE false; SELECT 'locked';\n",
    );
    try {
      assert.deepEqual(await locked, ["locked"]);
      await assert.rejects(call("install"), { observedState: "clean-740" });
    } finally {
      holder.stdin.end("ROLLBACK;\n");
      assert.equal((await finished)[0], 0);
    }
    t.diagnostic(
      "An already admitted writer prevented all nine triggers from being installed.",
    );

    const foreignVersion = "20990101010101";
    // Insert a foreign migration after client preflight, before the write session.
    await assert.rejects(
      call("install", {
        writeQuery: (_, sql) => {
          query(
            `INSERT INTO supabase_migrations.schema_migrations(version) VALUES ('${foreignVersion}')`,
          );
          return query(sql);
        },
      }),
      { observedState: undefined },
    );
    assert.equal(
      query(
        "SELECT to_regprocedure('private.reject_organization_change()') IS NULL",
      ),
      "t",
    );
    query(
      `DELETE FROM supabase_migrations.schema_migrations WHERE version='${foreignVersion}'`,
    );

    // Race an identical installer into the window between inspect and mutation.
    // The inner winner commits. The outer call must recheck under lock and stop.
    await assert.rejects(
      call("install", {
        writeQuery: async (_, sql) => {
          assert.equal((await call("install")).state, "guarded-740");
          return query(sql);
        },
      }),
      { observedState: "guarded-740" },
    );
    const noWrite = {
      writeQuery: () => assert.fail("already completed, no second write"),
    };
    assert.equal((await call("install", noWrite)).state, "guarded-740");
    await assert.rejects(
      call("apply", noWrite, "b".repeat(64)),
      /release owner/u,
    );
    assert.equal(
      query(
        "SELECT count(*) FROM pg_trigger WHERE tgfoid='private.reject_organization_change()'::regprocedure AND tgenabled='A'",
      ),
      "9",
    );
    t.diagnostic(
      "A foreign ledger entry and a competing installer were detected under the mutation locks.",
    );

    const token = "'f1741003-0000-4000-8000-000000000001'";
    const user = "'f1741000-0000-4000-8000-000000000002'";
    const accept = `SELECT public.accept_organization_invitation(${user},${token})->>'status'`;
    const denied = (sql) =>
      assert.throws(
        () => query(sql),
        (err) =>
          err.stderr.includes(
            "55006: Organization membership changes are temporarily paused.",
          ),
      );
    const checkBoundaries = () => {
      denied(
        "SET ROLE service_role; UPDATE public.organization_invitations SET status='cancelled' WHERE token=" +
          token,
      );
      denied(
        "SET session_replication_role=replica; TRUNCATE public.organization_autojoin_suppressions",
      );
      query(
        "UPDATE public.organizations SET name='Rehearsal',join_code=join_code WHERE username='cutover-rehearsal'",
      );
      assert.equal(
        query(
          "SELECT name FROM public.organizations WHERE username='cutover-rehearsal'",
        ),
        "Rehearsal",
      );
    };
    checkBoundaries();
    // Verify unrelated objects are checked even while the guard is installed.
    query("CREATE TABLE private.cutover_foreign_test(id int)");
    await assert.rejects(call("apply", noWrite), /release owner/u);
    query("DROP TABLE private.cutover_foreign_test");
    query(
      "ALTER TABLE public.organization_members DISABLE TRIGGER review_org_write_hold",
    );
    await assert.rejects(call("inspect"), /release owner/u);
    query(
      "ALTER TABLE public.organization_members ENABLE ALWAYS TRIGGER review_org_write_hold",
    );
    query(
      "COMMENT ON TRIGGER review_org_write_hold ON public.organization_members IS 'foreign'",
    );
    await assert.rejects(call("apply", noWrite), /release owner/u);
    query(
      `COMMENT ON TRIGGER review_org_write_hold ON public.organization_members IS 'lets-assist:organization-cutover:741:guard:${releaseId}'`,
    );

    // Force the ledger INSERT to fail after the migration body has run.
    query(`CREATE FUNCTION supabase_migrations.fail_cutover_test() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'test ledger failure'; END; $$;
    REVOKE ALL ON FUNCTION supabase_migrations.fail_cutover_test() FROM PUBLIC, anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION supabase_migrations.fail_cutover_test() TO postgres;
    CREATE TRIGGER fail_cutover_test BEFORE INSERT ON supabase_migrations.schema_migrations
    FOR EACH ROW EXECUTE FUNCTION supabase_migrations.fail_cutover_test();`);
    await assert.rejects(call("apply"), { observedState: "guarded-740" });
    assert.equal(
      query(
        "SELECT to_regprocedure('public.accept_organization_invitation(uuid,uuid)') IS NULL",
      ),
      "t",
    );
    query(
      "DROP TRIGGER fail_cutover_test ON supabase_migrations.schema_migrations; DROP FUNCTION supabase_migrations.fail_cutover_test()",
    );
    const loseAcknowledgment = {
      writeQuery: (_, sql) => {
        query(sql);
        throw new Error("simulated disconnect after COMMIT");
      },
    };
    await assert.rejects(call("apply", loseAcknowledgment), {
      observedState: "guarded-741",
    });
    assert.equal((await call("apply", noWrite)).state, "guarded-741");
    checkBoundaries();
    denied("SET ROLE service_role; " + accept);
    await assert.rejects(
      call("reopen", noWrite, "b".repeat(64)),
      /release owner/u,
    );
    // Tampering with only the persisted migration bytes also prevents reopening.
    query(
      "UPDATE supabase_migrations.schema_migrations SET statements = array_append(statements,'-- foreign') WHERE version='20261203224247'",
    );
    await assert.rejects(call("reopen", noWrite), /release owner/u);
    query(
      "UPDATE supabase_migrations.schema_migrations SET statements=statements[1:1] WHERE version='20261203224247'",
    );
    t.diagnostic(
      "Ledger failure rolled back the migration body. Lost commit acknowledgment reconciled to guarded 741.",
    );

    await assert.rejects(call("reopen", loseAcknowledgment), {
      observedState: "reopened-741",
    });
    assert.equal((await call("reopen", noWrite)).state, "reopened-741");
    await assert.rejects(
      call("reopen", noWrite, "b".repeat(64)),
      /release owner/u,
    );
    const acceptAsService = () => query("SET ROLE service_role; " + accept);
    assert.equal(acceptAsService(), "accepted");
    assert.equal(acceptAsService(), "accepted");
    assert.equal(
      query(
        `SELECT count(*) FROM public.organization_members WHERE user_id=${user} AND role='staff'`,
      ),
      "1",
    );
    t.diagnostic(
      "Reopen required the owner, preserved its receipt, and allowed one staff membership across two acceptances.",
    );
  },
);
