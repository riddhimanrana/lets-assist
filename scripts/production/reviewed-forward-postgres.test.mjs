// Opt in only on the disposable 742 database created by the historical
// organization and classifier integration tests. Rehearses each approved forward release.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import {
  verifyBusyStorage,
  verifyProjectStorageAccess,
  verifyReleaseRaces,
} from "../local-dev/verify-release-races.mjs";
import { getCsfIsolatedSupabaseEnv } from "../local-dev/dv-local-env.mjs";
import { productionRef } from "./app-release-checks.mjs";
import {
  applyForwardMigrations,
  prepareMigration,
} from "./forward-migration-release.mjs";
import { historicalReleaseTestFixture } from "./historical-release-test-fixture.mjs";
import {
  release748Head,
  release748Receipt,
  release749Head,
  release749Receipt,
  release750Head,
  release750Receipt,
  release751Head,
  release751Receipt,
} from "./reviewed-forward-releases.mjs";

const workDir = process.env.REVIEWED_FORWARD_TEST_WORKDIR;
test(
  "742 → 748 → 749 → 750 → 751 rolls back catalog drift, reconciles a lost commit and verifies the saved SQL on PostgreSQL",
  { skip: !workDir && "requires the owned 742 test stack", timeout: 90000 },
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
    const query = (sql) =>
      execFileSync("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1"], {
        env,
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
    for (const { head, proof, from, to } of [
      { head: release748Head, proof: release748Receipt, from: 742, to: 748 },
      { head: release749Head, proof: release749Receipt, from: 748, to: 749 },
      { head: release750Head, proof: release750Receipt, from: 749, to: 750 },
      { head: release751Head, proof: release751Receipt, from: 750, to: 751 },
    ]) {
      const fixture = historicalReleaseTestFixture(head);
      t.after(fixture.dispose);
      const config = {
        cwd: fixture.cwd,
        projectRef: productionRef,
        token: "fictional-local-" + to,
      };
      const { query: sql } = prepareMigration(config.cwd);

      // A new grant inside the final transaction must invalidate the catalog.
      const guard = "DO $release_" + to + "_check$";
      const fence = sql.lastIndexOf(guard);
      assert.ok(fence > 0);
      const restrictedFunction =
        to === 751
          ? "public.my_organization_outreach_preference(uuid,uuid,boolean,uuid)"
          : to === 750
            ? "public.organization_test_checkout_history(uuid,uuid)"
            : "public.get_admin_queue_snapshot(uuid)";
      const broken =
        sql.slice(0, fence) +
        `GRANT EXECUTE ON FUNCTION ${restrictedFunction} TO authenticated;\n` +
        sql.slice(fence);
      assert.throws(
        () => query(broken),
        /Release ledger, catalog or migration receipt differs/u,
      );
      assert.equal(
        query("SELECT count(*) FROM supabase_migrations.schema_migrations"),
        String(from),
      );
      if (from === 742) {
        assert.equal(
          query(
            "SELECT to_regclass('private.organization_test_checkouts') IS NULL",
          ),
          "t",
        );
      } else if (from === 750) {
        assert.equal(
          query(
            `SELECT pg_get_functiondef('app_private.outreach_recipients(uuid,uuid,text[],text)'::regprocedure) LIKE '%pref.subscribed%'`,
          ),
          "t",
        );
      } else if (from === 749) {
        assert.equal(
          query(`SELECT to_regprocedure('public.join_reviewed_organization_with_code(uuid,text,uuid)') IS NULL
            AND to_regprocedure('public.organization_test_checkout_history(uuid,uuid)') IS NULL`),
          "t",
        );
      } else {
        assert.equal(
          query(
            "SELECT pg_catalog.pg_get_functiondef('app_private.guard_project_asset_object_delete()'::regprocedure) LIKE '%v_name_project%'",
          ),
          "t",
        );
      }

      if (to === 749) {
        verifyProjectStorageAccess(query, 748);
        await verifyBusyStorage(env, query, sql);
        const drift =
          sql.slice(0, fence) +
          'ALTER POLICY "Project managers can read own project images" ON storage.objects USING (true);\n' +
          sql.slice(fence);
        assert.throws(
          () => query(drift),
          /Release ledger, catalog or migration receipt differs/u,
        );
        assert.equal(
          query("SELECT count(*) FROM supabase_migrations.schema_migrations"),
          "748",
        );
      }
      let mutations = 0;
      const local = async (url, options) => {
        const { query: statement } = JSON.parse(options.body);
        if (
          !url.endsWith("/read-only") &&
          !statement.startsWith("BEGIN READ ONLY;")
        ) {
          mutations++;
          assert.equal(statement, sql);
          const started = performance.now();
          query(statement);
          console.log(
            "Release " +
              to +
              " full local transaction including psql startup: " +
              Math.round(performance.now() - started) +
              " ms.",
          );
          throw new Error("Synthetic lost commit acknowledgement");
        }
        const rows = query(statement);
        const result = statement.startsWith("SELECT version::text")
          ? rows.split("\n").map((version) => ({ version }))
          : statement.includes(guard)
            ? [{ valid: rows === "t" }]
            : statement.includes("csf_target_schema_verified")
              ? [{ csf_target_schema_verified: Number(rows) }]
              : [{ valid: rows === "t" }];
        return { ok: true, json: async () => result };
      };
      const receipt = await applyForwardMigrations(config, local);
      assert.equal(receipt.responseLost, true);
      assert.equal(receipt.applied.length, to - from);
      if (to === 749) {
        const postcondition = sql.slice(fence, sql.lastIndexOf("COMMIT;"));
        const elapsed = query(`BEGIN READ ONLY;
          SET LOCAL search_path = public, extensions;
          SET LOCAL standard_conforming_strings = on;
          SET LOCAL statement_timeout = '5s';
          ${postcondition}
          SELECT round(1000*extract(epoch FROM clock_timestamp()-transaction_timestamp()));
          ROLLBACK;`);
        assert.match(elapsed, /^\d+$/u);
        console.log("Isolated 749 final catalog guard: " + elapsed + " ms.");
      }
      assert.equal(query(`SELECT ${proof}`), "t");
      assert.equal(query(`SELECT ${release748Receipt}`), "t");
      assert.deepEqual(
        (await applyForwardMigrations(config, local)).applied,
        [],
      );
      assert.equal(mutations, 1);
      assert.equal(
        query("SELECT count(*) FROM supabase_migrations.schema_migrations"),
        String(to),
      );
      if (to >= 749) verifyProjectStorageAccess(query, to);
      if (to === 751) {
        assert.equal(query(`SELECT ${release750Receipt}`), "t");
        assert.equal(
          query(`SELECT pg_get_functiondef('app_private.outreach_recipients(uuid,uuid,text[],text)'::regprocedure) NOT LIKE '%pref.subscribed%'
          AND has_function_privilege('service_role', 'public.my_organization_outreach_preference(uuid,uuid,boolean,uuid)', 'execute')
          AND NOT has_function_privilege('authenticated', 'public.my_organization_outreach_preference(uuid,uuid,boolean,uuid)', 'execute')`),
          "t",
        );
      }
      if (to === 750) {
        assert.equal(query(`SELECT ${release749Receipt}`), "t");
        assert.equal(
          query(`SELECT to_regprocedure('public.join_organization_with_code(uuid,text)') IS NOT NULL
            AND has_function_privilege('service_role', 'public.join_reviewed_organization_with_code(uuid,text,uuid)', 'execute')
            AND NOT has_function_privilege('authenticated', 'public.organization_test_checkout_history(uuid,uuid)', 'execute')`),
          "t",
        );
      }
    }
    await verifyReleaseRaces(env, query, release751Head);
  },
);
