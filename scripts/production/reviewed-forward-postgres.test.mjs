// Opt in only on the disposable 742 database created by the historical
// organization and classifier integration tests. Rehearses three distinct releases.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  verifyBusyStorage,
  verifyProjectStorageAccess,
  verifyReleaseRaces,
} from "../local-dev/verify-release-races.mjs";
import { getCsfIsolatedSupabaseEnv } from "../local-dev/dv-local-env.mjs";
import {
  developmentCronChangeSql,
  readDevelopmentCronSnapshot,
} from "../hosted-development/cutover-cron-control-sql.mjs";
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
} from "./reviewed-forward-releases.mjs";

const workDir = process.env.REVIEWED_FORWARD_TEST_WORKDIR;
test(
  "742 → 748 → 749 → 750 rolls back catalog drift, reconciles a lost commit and verifies the saved SQL on PostgreSQL",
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
    ]) {
      const fixture = historicalReleaseTestFixture(head);
      t.after(fixture.dispose);
      const config = {
        cwd: fixture.cwd,
        projectRef: productionRef,
        token: "fictional-local-" + to,
      };
      const { query: sql, prefix } = prepareMigration(config.cwd);

      // A new grant inside the final transaction must invalidate the catalog.
      const guard = "DO $release_" + to + "_check$";
      const fence = sql.lastIndexOf(guard);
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
        String(from),
      );
      if (from === 742) {
        assert.equal(
          query(
            "SELECT to_regclass('private.organization_test_checkouts') IS NULL",
          ),
          "t",
        );
      } else if (from === 748) {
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
      if (to === 750) {
        // Use this disposable database only. Verify both original identities
        // and active flags before allowing the release rehearsal to continue.
        const jobs = () =>
          readDevelopmentCronSnapshot({}, (_url, statement) => query(statement))
            .jobs;
        const before = jobs();
        const paused = before.map((job) => ({ ...job, active: false }));
        query(developmentCronChangeSql(prefix, before, paused, "pause"));
        assert.deepEqual(jobs(), paused);
        if (before.some((job) => job.active)) {
          // psql exits at the first guard. Feed the complete negative case
          // from a fixture file so an early pipe close cannot mask its error.
          const stale = join(fixture.cwd, "stale-jobs.sql");
          writeFileSync(
            stale,
            developmentCronChangeSql(prefix, before, paused, "pause"),
            { flag: "wx", mode: 0o600 },
          );
          assert.throws(
            () =>
              execFileSync(
                "psql",
                ["-XqAt", "-v", "ON_ERROR_STOP=1", "-f", stale],
                {
                  env,
                  timeout: 20000,
                  stdio: ["ignore", "pipe", "pipe"],
                  encoding: "utf8",
                },
              ),
            /division by zero/u,
          );
          assert.deepEqual(jobs(), paused);
        }
        query(developmentCronChangeSql(prefix, paused, before, "resume"));
        assert.deepEqual(jobs(), before);
        console.log(
          "749 Development rehearsal paused four jobs and restored exactly the original flags.",
        );
        verifyProjectStorageAccess(query, 749);
        // A member publicly listed on 749 stays listed. A hidden membership
        // stays hidden. New members after the upgrade must opt in.
        query(`INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
          SELECT ('fd192300-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
            'authenticated','authenticated','upgrade-listing-'||n||'@local.test','{}','{}'
          FROM generate_series(1,3) n;
          INSERT INTO public.feedback(user_id,section,email,title,feedback,metadata)
          VALUES ('fd192300-0000-4000-8000-000000000002','idea','author@local.test',
            'Upgrade feedback fixture','Original submission','{"adminModeration":{"status":"approved"}}');
          INSERT INTO public.organizations(id,name,username,type,join_code,show_members_publicly)
          VALUES ('fd192400-0000-4000-8000-000000000001','Fictional directory','upgrade-directory','school','924746',true);
          INSERT INTO public.organization_members(organization_id,user_id,role,is_visible,status) VALUES
          ('fd192400-0000-4000-8000-000000000001','fd192300-0000-4000-8000-000000000001','admin',true,'active'),
          ('fd192400-0000-4000-8000-000000000001','fd192300-0000-4000-8000-000000000002','member',false,'active');`);
        assert.equal(
          query(
            "SELECT public_member_count FROM public.organization_public_read_model WHERE username='upgrade-directory'",
          ),
          "1",
        );
        const drift =
          sql.slice(0, fence) +
          'ALTER POLICY "Org admins can manage contact import rows" ON public.organization_contact_import_rows USING (true);\n' +
          sql.slice(fence);
        assert.throws(
          () => query(drift),
          /Release ledger, catalog or migration receipt differs/u,
        );
        assert.equal(
          query("SELECT count(*) FROM supabase_migrations.schema_migrations"),
          "749",
        );
        assert.equal(query(`SELECT ${release749Receipt}`), "t");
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
      if (to >= 749) {
        const postcondition = sql.slice(fence, sql.lastIndexOf("COMMIT;"));
        const elapsed = query(`BEGIN READ ONLY;
          SET LOCAL search_path = public, extensions;
          SET LOCAL standard_conforming_strings = on;
          SET LOCAL statement_timeout = '5s';
          ${postcondition}
          SELECT round(1000*extract(epoch FROM clock_timestamp()-transaction_timestamp()));
          ROLLBACK;`);
        assert.match(elapsed, /^\d+$/u);
        console.log(
          "Isolated " + to + " final catalog guard: " + elapsed + " ms.",
        );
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
    }
    const outcome =
      query(`INSERT INTO public.organization_members(organization_id,user_id,role,status) VALUES
      ('fd192400-0000-4000-8000-000000000001','fd192300-0000-4000-8000-000000000003','member','active');
      SELECT string_agg(public_listing_enabled::text,',' ORDER BY user_id) FROM public.organization_members
        WHERE organization_id='fd192400-0000-4000-8000-000000000001';
      SET ROLE anon;
      SELECT user_id FROM public.organization_public_member_read_model WHERE organization_id='fd192400-0000-4000-8000-000000000001';
      SELECT public_member_count FROM public.organization_public_read_model WHERE username='upgrade-directory';`);
    assert.equal(
      outcome,
      "true,true,false\nfd192300-0000-4000-8000-000000000001\n1",
    );
    console.log(
      "Existing directory listings survived the upgrade and new memberships remained private.",
    );
    assert.equal(
      query(`SELECT f.feedback, f.metadata#>>'{adminModeration,status}', r.status
        FROM public.feedback f JOIN app_private.feedback_review_targets r USING (id)
        WHERE f.title='Upgrade feedback fixture'`),
      "Original submission|approved|pending",
      "The upgrade must preserve the submission without treating author-controlled metadata as a review.",
    );
    verifyProjectStorageAccess(query, 750);
    await verifyReleaseRaces(env, query);
  },
);
