import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test, after } from "node:test";
import { acceptedCatalogQuery } from "./app-release-catalog.mjs";
import { productionRef, verifySchema } from "./app-release-checks.mjs";
import {
  applyForwardMigrations,
  prepareMigration,
} from "./forward-migration-release.mjs";
import { historicalReleaseTestFixture } from "./historical-release-test-fixture.mjs";
import { classifierReceipt } from "./hours-classifier-catalog.mjs";
import { migrationDigests } from "./migration-digests.mjs";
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

const fixture = historicalReleaseTestFixture(release748Head);
after(fixture.dispose);
const config = {
  cwd: fixture.cwd,
  projectRef: productionRef,
  token: "synthetic-748",
};
const { versions, prefix, query } = prepareMigration(config.cwd);

test("the 742 predecessor and 748 catalog wrap exactly one reviewed transaction", () => {
  assert.equal(versions.length, 748);
  assert.equal(prefix.length, 742);
  assert.deepEqual(versions.slice(-6), [
    "20261209195215",
    "20261213223000",
    "20261214095124",
    "20261214100035",
    "20261214102151",
    "20261214103631",
  ]);
  assert.match(query, /^BEGIN;/u);
  assert.match(query, /COMMIT;$/u);
  assert.equal(
    query.match(
      /INSERT INTO supabase_migrations.schema_migrations\(version,name,statements\)/gu,
    )?.length,
    6,
  );
  assert.ok(query.includes("pg_advisory_xact_lock_shared(592043, 1)"));
  const before = query.indexOf(
    acceptedCatalogQuery("", prefix).trim().replace(/;$/u, ""),
  );
  const after = query.indexOf(
    acceptedCatalogQuery("", versions).trim().replace(/;$/u, ""),
  );
  assert.ok(before > 0 && after > before);
  const writes = versions
    .slice(-6)
    .map((version) => query.indexOf(`VALUES ('${version}','`));
  assert.ok(
    writes.every((pos, i) => pos > (writes[i - 1] ?? before) && pos < after),
  );
  assert.ok(query.indexOf(classifierReceipt) < writes[0]);
  assert.ok(query.includes(release748Receipt));
  assert.equal(
    prepareMigration(config.cwd, readFileSync, versions).query.includes(
      "INSERT INTO supabase_migrations.schema_migrations",
    ),
    false,
  );
});

test("an unapproved prefix, noncanonical source, or changed byte is rejected", () => {
  for (const length of [741, 743, 744, 745, 746, 747])
    assert.throws(() =>
      prepareMigration(config.cwd, readFileSync, versions.slice(0, length)),
    );
  assert.throws(() =>
    prepareMigration(config.cwd, readFileSync, [...prefix].reverse()),
  );
  assert.throws(() =>
    prepareMigration(config.cwd, readFileSync, [...versions, "20991231235959"]),
  );
  for (const version of [versions[0], versions[741], ...versions.slice(-6)]) {
    assert.throws(
      () =>
        prepareMigration(config.cwd, (name, ...args) =>
          name.includes("/" + version + "_")
            ? "SELECT 1;"
            : readFileSync(name, ...args),
        ),
      /reviewed bytes/u,
    );
  }
  const original = Object.entries(migrationDigests).sort(([a], [b]) =>
    a < b ? -1 : 1,
  );
  assert.equal(original.length, 741);
  assert.equal(
    createHash("sha256").update(JSON.stringify(original)).digest("hex"),
    "c7ca2d6a6aed3ddf795da291282d852f083d560b9db8884e9629c07cc72f2b3c",
  );
  assert.throws(() => acceptedCatalogQuery("", versions.slice(0, -1)));
  assert.throws(() =>
    acceptedCatalogQuery("", [...versions, "20991231235959"]),
  );
});

function provider({
  target = { prefix, versions, query },
  initial = target.prefix,
  lost = false,
  rollback = false,
  worker = false,
  bad = "",
} = {}) {
  let writes = 0;
  let ledger = initial;
  const reads = [];
  const fetcher = async (url, options) => {
    const { query: sql } = JSON.parse(options.body);
    let result;
    if (url.endsWith("/read-only") || sql.startsWith("BEGIN READ ONLY;")) {
      reads.push(sql);
      if (sql.startsWith("SELECT version::text"))
        result = ledger.map((version) => ({ version }));
      else if (
        sql.includes("DO $release_" + target.versions.length + "_check$")
      ) {
        assert.ok(sql.startsWith("BEGIN READ ONLY;"));
        assert.ok(sql.includes("SET LOCAL search_path = public, extensions;"));
        assert.ok(sql.includes(classifierReceipt));
        // Ignore quoted catalog fingerprints and SQL literals when checking
        // that the rehearsal does not contain a mutating statement.
        assert.doesNotMatch(
          sql.replace(/'(?:''|[^'])*'/gu, ""),
          /(?:^|;)\s*(?:INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|GRANT|REVOKE|TRUNCATE)\b/imu,
        );
        result = [
          {
            valid:
              bad !== "742" &&
              !(bad === "749" && sql.includes(release749Receipt)) &&
              !(bad === "751" && sql.includes(release751Receipt)) &&
              !(bad === "750" && sql.includes(release750Receipt)) &&
              !(bad === "748" && sql.includes(release748Receipt)),
          },
        ];
      } else if (sql.includes("csf_target_schema_verified"))
        result = [{ csf_target_schema_verified: bad === "catalog" ? 0 : 1 }];
      else
        result = [
          {
            valid:
              !(worker && sql.includes("csf_release_worker_controls")) &&
              !(bad === "751" && sql.includes(release751Receipt)) &&
              !(bad === "750" && sql.includes(release750Receipt)) &&
              !(bad === "749" && sql.includes(release749Receipt)) &&
              !(bad === "748" && sql.includes(release748Receipt)) &&
              !(bad === "742" && sql.includes(classifierReceipt)),
          },
        ];
    } else {
      writes++;
      assert.equal(sql, target.query);
      if (!rollback) ledger = target.versions;
      if (lost) throw new Error("synthetic lost response");
      result = [];
    }
    return { ok: true, json: async () => result };
  };
  return { fetcher, writes: () => writes, reads };
}

for (const lost of [false, true]) {
  test(
    "one apply and a read-only retry with lost response = " + lost,
    async () => {
      const db = provider({ lost });
      const receipt = await applyForwardMigrations(config, db.fetcher);
      assert.deepEqual(receipt.applied, versions.slice(-6));
      assert.equal(receipt.responseLost, lost);
      assert.equal(
        db.reads.filter((sql) => sql.includes("DO $release_748_check$")).length,
        1,
      );
      assert.equal(db.writes(), 1);
      assert.ok(
        db.reads.some(
          (sql) =>
            sql.includes("get_admin_queue_snapshot") &&
            sql.includes("organization_billing_estimate"),
        ),
      );
      assert.ok(db.reads.some((sql) => sql.includes(release748Receipt)));
      assert.deepEqual(
        (await applyForwardMigrations(config, db.fetcher)).applied,
        [],
      );
      assert.equal(db.writes(), 1);
    },
  );
}
test("enabled workers and unsupported starting ledgers never write", async () => {
  for (const options of [
    { worker: true },
    { initial: versions.slice(0, 741) },
    { initial: versions.slice(0, 743) },
    { initial: versions.slice(0, 745) },
    { initial: versions.slice(0, 747) },
    { bad: "742" },
  ]) {
    const db = provider(options);
    await assert.rejects(applyForwardMigrations(config, db.fetcher));
    assert.equal(db.writes(), 0);
  }
});
test("a lost write with no commit requires reconciliation and is never resent", async () => {
  const db = provider({ lost: true, rollback: true });
  await assert.rejects(
    applyForwardMigrations(config, db.fetcher),
    /reconciliation/u,
  );
  assert.equal(db.writes(), 1);
});
for (const bad of ["catalog", "742", "748"]) {
  test(
    "the app gate rejects a mismatched " + bad + " verification after rollout",
    async () => {
      const db = provider({ initial: versions, bad });
      await assert.rejects(
        verifySchema(config, db.fetcher),
        /receipt|catalog/u,
      );
      assert.equal(db.writes(), 0);
    },
  );
}

const assets = historicalReleaseTestFixture(release749Head);
after(assets.dispose);
const upgrade = { ...config, cwd: assets.cwd };
const target = prepareMigration(assets.cwd);

test("749 pins the guard and both sides of the project storage policy change", () => {
  assert.deepEqual(target.prefix, versions);
  assert.deepEqual(target.versions, [...versions, "20261215100108"]);
  assert.equal(
    target.query.match(/INSERT INTO supabase_migrations\.schema_migrations/gu)
      ?.length,
    1,
  );
  assert.equal(target.query.match(/^DO \$release_749_check\$/gmu)?.length, 2);
  assert.ok(target.preflight.includes(release748Receipt));
  assert.ok(!target.preflight.includes(release749Receipt));
  assert.ok(target.query.includes(release749Receipt));
  const before = "20e8c7d6bee8e6de48c1cab4343e12fe";
  const after = "96687b5965adf8d824d5c37706cc4c2e";
  assert.ok(
    target.preflight.includes(before) && !target.preflight.includes(after),
  );
  const postcondition = target.query.slice(
    target.query.lastIndexOf("DO $release_749_check$"),
  );
  assert.ok(postcondition.includes(after) && !postcondition.includes(before));
  const ddl = target.query.indexOf(
    "CREATE OR REPLACE FUNCTION app_private.guard_project_asset_object_delete()",
  );
  assert.ok(ddl > target.query.indexOf(release748Receipt));
  assert.ok(ddl < target.query.indexOf(release749Receipt));
  for (const limit of [
    "SET LOCAL lock_timeout = '1s';",
    "SET LOCAL statement_timeout = '5s';",
  ]) {
    assert.ok(
      target.query.indexOf(limit) > target.query.indexOf(release748Receipt),
    );
    assert.ok(target.query.indexOf(limit) < ddl);
    assert.ok(!target.preflight.includes(limit));
  }
  for (const version of [versions[0], release748Head, release749Head])
    assert.throws(
      () =>
        prepareMigration(assets.cwd, (name, ...args) =>
          name.includes("/" + version + "_")
            ? "SELECT 1;"
            : readFileSync(name, ...args),
        ),
      /reviewed bytes/u,
    );
  assert.throws(() => prepareMigration(assets.cwd, readFileSync, prefix));
  assert.throws(() =>
    prepareMigration(assets.cwd, readFileSync, versions.slice(0, -1)),
  );
  assert.throws(() =>
    acceptedCatalogQuery("", [...target.versions, "20991231235959"]),
  );
});

test("749 refuses incomplete predecessors and active workers without attempting a write", async () => {
  for (const options of [
    { initial: prefix },
    { bad: "742" },
    { bad: "748" },
    { worker: true },
  ]) {
    const db = provider({ target, ...options });
    await assert.rejects(applyForwardMigrations(upgrade, db.fetcher));
    assert.equal(db.writes(), 0);
  }
});

test("749 checks the ledger after a lost response and never reissues a write", async () => {
  const db = provider({ target, lost: true });
  const result = await applyForwardMigrations(upgrade, db.fetcher);
  assert.deepEqual(result.applied, [release749Head]);
  assert.equal(result.responseLost, true);
  assert.deepEqual(
    (await applyForwardMigrations(upgrade, db.fetcher)).applied,
    [],
  );
  assert.equal(db.writes(), 1);
  const aborted = provider({ target, lost: true, rollback: true });
  await assert.rejects(
    applyForwardMigrations(upgrade, aborted.fetcher),
    /reconciliation/u,
  );
  assert.equal(aborted.writes(), 1);
});

test("the app still needs all three release receipts and the exact 749 catalog", async () => {
  for (const bad of ["742", "748", "749", "catalog"]) {
    const db = provider({ target, initial: target.versions, bad });
    await assert.rejects(verifySchema(upgrade, db.fetcher), /receipt|catalog/u);
    assert.equal(db.writes(), 0);
  }
});

const organization = historicalReleaseTestFixture(release750Head);
after(organization.dispose);
const rollout = { ...config, cwd: organization.cwd };
const school = prepareMigration(rollout.cwd);

test("750 requires 749, preserves its storage policies and checks the three organization functions", () => {
  assert.deepEqual(school.prefix, target.versions);
  assert.deepEqual(school.versions, [...target.versions, "20261219233720"]);
  assert.ok(school.preflight.includes(release749Receipt));
  assert.ok(!school.preflight.includes(release750Receipt));
  assert.equal(
    school.query.match(/INSERT INTO supabase_migrations\.schema_migrations/gu)
      ?.length,
    1,
  );
  const post = school.query.slice(
    school.query.lastIndexOf("DO $release_750_check$"),
  );
  for (const proof of [
    classifierReceipt,
    release748Receipt,
    release749Receipt,
    release750Receipt,
  ])
    assert.ok(post.includes(proof));
  for (const sql of [school.preflight, post])
    assert.ok(sql.includes("96687b5965adf8d824d5c37706cc4c2e"));
  for (const functionName of [
    "join_reviewed_organization_with_code",
    "organization_test_checkout_history",
  ]) {
    assert.ok(!school.preflight.includes(functionName));
    assert.ok(post.includes(functionName));
  }
  assert.ok(school.preflight.includes("08a555a1595877ac2aeec418bcc7cd02"));
  assert.ok(post.includes("4d799025127c22dcea3208dbacfe9b55"));
  assert.throws(() => prepareMigration(rollout.cwd, readFileSync, versions));
  for (const version of [release749Head, release750Head])
    assert.throws(
      () =>
        prepareMigration(rollout.cwd, (name, ...args) =>
          name.includes("/" + version + "_")
            ? "SELECT 1;"
            : readFileSync(name, ...args),
        ),
      /reviewed bytes/u,
    );
});

test("750 verifies the predecessor before writing and reconciles a lost response once", async () => {
  for (const bad of ["742", "748", "749"]) {
    const db = provider({ target: school, bad });
    await assert.rejects(applyForwardMigrations(rollout, db.fetcher));
    assert.equal(db.writes(), 0);
  }
  const db = provider({ target: school, lost: true });
  const result = await applyForwardMigrations(rollout, db.fetcher);
  assert.deepEqual(result.applied, [release750Head]);
  assert.equal(result.responseLost, true);
  assert.deepEqual(
    (await applyForwardMigrations(rollout, db.fetcher)).applied,
    [],
  );
  assert.equal(db.writes(), 1);
});

test("app promotion requires the exact 750 catalog and every release receipt", async () => {
  for (const bad of ["742", "748", "749", "750", "catalog"]) {
    const db = provider({ target: school, initial: school.versions, bad });
    await assert.rejects(verifySchema(rollout, db.fetcher), /receipt|catalog/u);
    assert.equal(db.writes(), 0);
  }
});

const eventEmails = historicalReleaseTestFixture(release751Head);
after(eventEmails.dispose);
const emailConfig = { ...config, cwd: eventEmails.cwd };
const emailTarget = prepareMigration(emailConfig.cwd);

test("751 changes only the two outreach functions after the reviewed 750 release", () => {
  assert.deepEqual(emailTarget.prefix, school.versions);
  assert.deepEqual(emailTarget.versions, [
    ...school.versions,
    "20261231231540",
  ]);
  assert.ok(emailTarget.preflight.includes(release750Receipt));
  assert.ok(!emailTarget.preflight.includes(release751Receipt));
  const post = emailTarget.query.slice(
    emailTarget.query.lastIndexOf("DO $release_751_check$"),
  );
  assert.ok(post.includes(release751Receipt));
  const catalog = (sql) =>
    new Map(
      [...sql.matchAll(/\('([^']+)','([a-f0-9]{32})'\)/gu)].map(
        ([, name, hash]) => [name, hash],
      ),
    );
  const before = catalog(emailTarget.preflight);
  const after = catalog(post);
  assert.deepEqual([...after.keys()], [...before.keys()]);
  assert.deepEqual(
    [...after.keys()].filter((name) => before.get(name) !== after.get(name)),
    [
      "function:app_private.outreach_recipients(p_org uuid, p_project uuid, p_audience text[], p_email text)",
      "function:public.my_organization_outreach_preference(p_org uuid, p_actor uuid, p_subscribed boolean, p_request uuid)",
    ],
  );
  assert.throws(() =>
    prepareMigration(emailConfig.cwd, readFileSync, target.versions),
  );
  assert.throws(
    () =>
      prepareMigration(emailConfig.cwd, (name, ...args) =>
        name.includes(release751Head)
          ? "SELECT 1;"
          : readFileSync(name, ...args),
      ),
    /reviewed bytes/u,
  );
});

test("751 refuses invalid receipts and reconciles an interrupted acknowledgement without writing again", async () => {
  for (const bad of ["742", "748", "749", "750", "751", "catalog"]) {
    const db = provider({
      target: emailTarget,
      initial: emailTarget.versions,
      bad,
    });
    await assert.rejects(
      verifySchema(emailConfig, db.fetcher),
      /receipt|catalog/u,
    );
    assert.equal(db.writes(), 0);
  }
  const denied = provider({ target: emailTarget, bad: "750" });
  await assert.rejects(applyForwardMigrations(emailConfig, denied.fetcher));
  assert.equal(denied.writes(), 0);
  const db = provider({ target: emailTarget, lost: true });
  const result = await applyForwardMigrations(emailConfig, db.fetcher);
  assert.deepEqual(result.applied, [release751Head]);
  assert.equal(result.responseLost, true);
  assert.deepEqual(
    (await applyForwardMigrations(emailConfig, db.fetcher)).applied,
    [],
  );
  assert.equal(db.writes(), 1);
});
