// Run on the disposable database just reopened by the 740 to 741 PostgreSQL
// test. This opt-in suite commits 742. The fixture contains only synthetic data.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { historicalReleaseTestFixture } from "./historical-release-test-fixture.mjs";
import { createInterface } from "node:readline";
import test from "node:test";
import { getCsfIsolatedSupabaseEnv } from "../local-dev/dv-local-env.mjs";
import { applyHoursClassifier } from "./hours-classifier-db.mjs";
import {
  classifierFile,
  classifierSha256,
} from "./hours-classifier-catalog.mjs";

const workDir = process.env.HOURS_CLASSIFIER_TEST_WORKDIR;
test(
  "742 checks drift, rolls back a failed transaction and commits while ordinary membership writes remain admitted",
  {
    skip:
      !workDir &&
      "requires an owned isolated database with its scoped 741 test receipt",
    timeout: 90_000,
  },
  async (t) => {
    const { dbUrl } = getCsfIsolatedSupabaseEnv({
      CSF_ISOLATED_WORK_DIR: workDir,
    });
    const u = new URL(dbUrl);
    const env = {
      PATH: process.env.PATH,
      PGHOST: u.hostname,
      PGPORT: u.port,
      PGDATABASE: u.pathname.slice(1),
      PGUSER: decodeURIComponent(u.username),
      PGPASSWORD: decodeURIComponent(u.password),
    };
    const args = ["-XqAt", "-v", "ON_ERROR_STOP=1"];
    const query = (sql) =>
      execFileSync("psql", args, {
        env,
        input: sql,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 15_000,
      }).trim();
    const version = classifierFile.slice(0, 14);
    const releaseFixture = historicalReleaseTestFixture(version);
    t.after(releaseFixture.dispose);
    const config = {
      cwd: releaseFixture.cwd,
      organizationOwner: "a".repeat(64),
    };
    const signature =
      "public.claim_due_hours_publications(timestamptz,integer)";
    const read = (_, sql) => query(sql);
    const noWrite = () => assert.fail("Unexpected migration write");
    const call = (write = noWrite, extra = {}) =>
      applyHoursClassifier({ ...config, ...extra }, { read, write });
    assert.equal(
      query(`SELECT max(version) FROM supabase_migrations.schema_migrations`),
      "20261203224247",
    );
    const prior = query(
      `SELECT md5(pg_get_functiondef('${signature}'::regprocedure))`,
    );
    await assert.rejects(
      call(noWrite, { organizationOwner: "b".repeat(64) }),
      /ledger, catalog or scoped migration receipt/u,
    );
    query(
      "INSERT INTO supabase_migrations.schema_migrations (version,name) VALUES ('20991231235959','synthetic')",
    );
    await assert.rejects(
      call(),
      /ledger, catalog or scoped migration receipt/u,
    );
    query(
      "DELETE FROM supabase_migrations.schema_migrations WHERE version='20991231235959'",
    );

    // Fail after the body and ledger insertion by violating the target catalog.
    // The entire transaction must roll back the replaced function and its ACL.
    query(`CREATE FUNCTION supabase_migrations.test_classifier_drift() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN GRANT EXECUTE ON FUNCTION ${signature} TO anon; RETURN NEW; END; $$;
    CREATE TRIGGER test_classifier_drift AFTER INSERT ON supabase_migrations.schema_migrations
      FOR EACH ROW EXECUTE FUNCTION supabase_migrations.test_classifier_drift();`);
    await assert.rejects(call(read), /not observed committed/u);
    assert.equal(
      query(`SELECT md5(pg_get_functiondef('${signature}'::regprocedure))`),
      prior,
    );
    assert.equal(
      query(
        `SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version='${version}'`,
      ),
      "0",
    );
    query("DROP FUNCTION supabase_migrations.test_classifier_drift() CASCADE;");

    // The real request hook uses this shared advisory lock. A membership writer
    // can hold its usual relation lock throughout the one-function transition.
    const writer = spawn("psql", args, {
      env,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const finished = once(writer, "close");
    t.after(() => writer.kill());
    const ready = once(createInterface({ input: writer.stdout }), "line");
    writer.stdin.write(`BEGIN;
SET LOCAL idle_in_transaction_session_timeout='30s';
DO $$ BEGIN PERFORM pg_advisory_xact_lock_shared(592043,1); END $$;
LOCK TABLE public.organization_members IN ROW EXCLUSIVE MODE;
SELECT 'admitted';\n`);
    try {
      assert.deepEqual(await ready, ["admitted"]);
      let writes = 0;
      const receipt = await call((_, sql) => {
        writes++;
        query(sql);
        throw new Error("lost commit acknowledgment");
      });
      assert.equal(receipt.outcome, "reconciled");
      assert.equal(receipt.migrationSha256, classifierSha256);
      assert.equal(writes, 1);
      assert.equal((await call()).outcome, "already-applied");
    } finally {
      writer.stdin.end("COMMIT;\n");
      await finished;
    }
    assert.equal(
      query(`SELECT has_function_privilege('service_role','${signature}','execute')
    AND NOT has_function_privilege('authenticated','${signature}','execute')
    AND NOT has_function_privilege('anon','${signature}','execute')`),
      "t",
    );
    // The app and idempotent release both reject a matching version with different SQL.
    query(
      `UPDATE supabase_migrations.schema_migrations SET statements=array_append(statements,'-- drift') WHERE version='${version}'`,
    );
    await assert.rejects(
      call(),
      /ledger, catalog or scoped migration receipt/u,
    );
    query(
      `UPDATE supabase_migrations.schema_migrations SET statements=statements[1:1] WHERE version='${version}'`,
    );
    assert.equal((await call()).outcome, "already-applied");
  },
);
