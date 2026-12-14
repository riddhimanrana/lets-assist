// Opt in only on the disposable 742 database created by the historical
// organization and classifier integration tests. Commits the reviewed 748 DDL.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { getCsfIsolatedSupabaseEnv } from "../local-dev/dv-local-env.mjs";
import { productionRef } from "./app-release-checks.mjs";
import {
  applyForwardMigrations,
  prepareMigration,
} from "./forward-migration-release.mjs";
import { historicalReleaseTestFixture } from "./historical-release-test-fixture.mjs";
import { release748Head, release748Receipt } from "./release-748.mjs";

const workDir = process.env.RELEASE_748_TEST_WORKDIR;
test(
  "748 rolls back catalog drift, reconciles a lost commit and verifies the saved SQL on PostgreSQL",
  { skip: !workDir && "requires the owned 742 test stack", timeout: 90000 },
  async (t) => {
    const { dbUrl } = getCsfIsolatedSupabaseEnv({
      CSF_ISOLATED_WORK_DIR: workDir,
    });
    const u = new URL(dbUrl);
    const query = (sql) =>
      execFileSync("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1"], {
        env: {
          PATH: process.env.PATH,
          PGHOST: u.hostname,
          PGPORT: u.port,
          PGDATABASE: u.pathname.slice(1),
          PGUSER: decodeURIComponent(u.username),
          PGPASSWORD: decodeURIComponent(u.password),
        },
        input: sql,
        stdio: ["pipe", "pipe", "pipe"],
        encoding: "utf8",
        timeout: 20000,
      }).trim();
    assert.equal(
      query("SELECT count(*) FROM supabase_migrations.schema_migrations"),
      "742",
    );
    assert.equal(
      query(
        "SELECT pg_catalog.obj_description(to_regprocedure('public.accept_organization_invitation(uuid,uuid)'), 'pg_proc')",
      ),
      "lets-assist:organization-cutover:741:reopened:" + "a".repeat(64),
    );
    const fixture = historicalReleaseTestFixture(release748Head);
    t.after(fixture.dispose);
    const config = {
      cwd: fixture.cwd,
      projectRef: productionRef,
      token: "fictional-local-748",
    };
    const { query: sql } = prepareMigration(config.cwd);

    // A new grant inside the final transaction must invalidate the catalog.
    const fence = sql.lastIndexOf("DO $release_748_check$");
    assert.ok(fence > 0);
    const broken =
      sql.slice(0, fence) +
      "GRANT EXECUTE ON FUNCTION public.get_admin_queue_snapshot(uuid) TO authenticated;\n" +
      sql.slice(fence);
    assert.throws(
      () => query(broken),
      /Release ledger, catalog or migration receipt differs/u,
    );
    assert.equal(
      query("SELECT count(*) FROM supabase_migrations.schema_migrations"),
      "742",
    );
    assert.equal(
      query(
        "SELECT to_regclass('private.organization_test_checkouts') IS NULL",
      ),
      "t",
    );

    let mutations = 0;
    const local = async (url, options) => {
      const { query: statement } = JSON.parse(options.body);
      if (
        !url.endsWith("/read-only") &&
        !statement.startsWith("BEGIN READ ONLY;")
      ) {
        mutations++;
        assert.equal(statement, sql);
        query(statement);
        throw new Error("Synthetic lost commit acknowledgement");
      }
      const rows = query(statement);
      const result = statement.startsWith("SELECT version::text")
        ? rows.split("\n").map((version) => ({ version }))
        : statement.includes("DO $release_748_check$")
          ? [{ valid: rows === "t" }]
          : statement.includes("csf_target_schema_verified")
            ? [{ csf_target_schema_verified: Number(rows) }]
            : [{ valid: rows === "t" }];
      return { ok: true, json: async () => result };
    };
    const receipt = await applyForwardMigrations(config, local);
    assert.equal(receipt.responseLost, true);
    assert.equal(receipt.applied.length, 6);
    assert.equal(query(`SELECT ${release748Receipt}`), "t");
    assert.deepEqual((await applyForwardMigrations(config, local)).applied, []);
    assert.equal(mutations, 1);
    assert.equal(
      query("SELECT count(*) FROM supabase_migrations.schema_migrations"),
      "748",
    );
  },
);
