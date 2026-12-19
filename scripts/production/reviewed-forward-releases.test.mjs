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
              !(bad === "748" && sql.includes(release748Receipt)) &&
              !(bad === "749" && sql.includes(release749Receipt)) &&
              !(bad === "750" && sql.includes(release750Receipt)),
          },
        ];
      } else if (sql.includes("csf_target_schema_verified"))
        result = [{ csf_target_schema_verified: bad === "catalog" ? 0 : 1 }];
      else
        result = [
          {
            valid:
              !(worker && sql.includes("csf_release_worker_controls")) &&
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

const accessFixture = historicalReleaseTestFixture(release750Head);
after(accessFixture.dispose);
const accessConfig = { ...config, cwd: accessFixture.cwd };
const access = prepareMigration(accessFixture.cwd);

test("750 applies reviewed organization, guest and feedback changes after the exact 749 receipt", () => {
  assert.deepEqual(access.prefix, target.versions);
  assert.deepEqual(access.versions, [...target.versions, "20261219022737"]);
  assert.equal(access.query.match(/^DO \$release_750_check\$/gmu)?.length, 2);
  assert.equal(
    access.query.match(/INSERT INTO supabase_migrations\.schema_migrations/gu)
      ?.length,
    1,
  );
  assert.ok(access.preflight.includes(release749Receipt));
  assert.ok(!access.preflight.includes(release750Receipt));
  assert.ok(
    access.query.includes(
      "CREATE OR REPLACE FUNCTION public.confirm_reviewed_guest_signup(",
    ),
  );
  const ddl = access.query.indexOf(
    "CREATE OR REPLACE FUNCTION public.remove_organization_member_with_autojoin_suppression(",
  );
  assert.ok(ddl > access.query.indexOf(release749Receipt));
  assert.ok(ddl < access.query.indexOf(release750Receipt));
  for (const limit of [
    "SET LOCAL lock_timeout = '1s';",
    "SET LOCAL statement_timeout = '5s';",
  ]) {
    assert.ok(
      access.query.indexOf(limit) > access.query.indexOf(release749Receipt),
    );
    assert.ok(access.query.indexOf(limit) < ddl);
  }
  const post = access.query.slice(
    access.query.lastIndexOf("DO $release_750_check$"),
  );
  for (const added of [
    "a7a90eeefd09bcb1b0cf4040bd13a52b",
    "3e221892ee9f4f6281abfa0a31934921",
    "ac332055ec2dd9924d5725bcf22404f4",
    "d3f7997ccd2f1aec80a6248b0c701c27",
    "f701fc217a139ff9f72a36a2a1ceb05c",
    "64fe33015282e9aa2dc4751614f9b462",
    "2c2a3672c8cad98b5c450b233c4df766",
    "55204fbcfdde3c1212c5aacaf6ff665a",
    "9bc5f67cc3b3c47fb0f533cf2d15d5a2",
  ]) {
    assert.ok(!access.preflight.includes(added));
    assert.ok(post.includes(added));
  }
  for (const [oldDigest, newDigest] of [
    ["a2d3467776637d7f68b52439e8a82144", "befedb762334c558e28fdfe59e2f0bee"],
    ["8eb4eca3ffdec6bbe54f4c68a32658f2", "782e2537af9e6705637c6a85cd9061c4"],
    ["efa64278d6890fb884022a75d0982a71", "d20fe8fe259e13db082cb6387ccbe1bc"],
    ["821f40a8d110a8148816d79e36d49234", "c583a4f1415ee85bb3a463ae898d767e"],
    ["08a555a1595877ac2aeec418bcc7cd02", "5a9a82af491bc10ba54f0d565382460e"],
    ["f72d24c0ff320c5b48a45066405daf05", "91d5246edf12d3ec68d48d927080c681"],
    ["4be27b9a5f0c3178f02d712701cc995a", "37c43a7dad40f530adcf845b053e8d9c"],
    ["09550d0ca0328082beadf3635ca302a1", "7b953f6a68f7904d36e410a3d7abe3ba"],
    ["a7c13596746b29d1f808f89dfa9c5ec3", "ef18727a2a701d8a8338b393697eea93"],
    ["be02c16363943e031f9f1783051b948f", "15770b04d58950dc9062add5c91faf02"],
    ["6dd1fc9a903e82ff4bbd904916e95c4d", "a5da5600d2bf997d90b84c0b3d4118ec"],
    ["755d13206f5372f20c282dab713369da", "ae8d8bcc3d6652086df70b1d59878bd3"],
  ]) {
    assert.ok(
      access.preflight.includes(oldDigest) &&
        !access.preflight.includes(newDigest),
    );
    assert.ok(post.includes(newDigest) && !post.includes(oldDigest));
  }
  for (const version of [
    versions[0],
    release748Head,
    release749Head,
    release750Head,
  ])
    assert.throws(
      () =>
        prepareMigration(accessFixture.cwd, (name, ...args) =>
          name.includes("/" + version + "_")
            ? "SELECT 1;"
            : readFileSync(name, ...args),
        ),
      /reviewed bytes/u,
    );
  assert.throws(() =>
    prepareMigration(accessFixture.cwd, readFileSync, versions),
  );
  assert.throws(() =>
    acceptedCatalogQuery("", [...access.versions, "20991231235959"]),
  );
});

test("750 fails closed on incompatible ledgers, receipts, workers or catalogs", async () => {
  for (const options of [
    { initial: versions },
    { bad: "742" },
    { bad: "748" },
    { bad: "749" },
    { worker: true },
  ]) {
    const db = provider({ target: access, ...options });
    await assert.rejects(applyForwardMigrations(accessConfig, db.fetcher));
    assert.equal(db.writes(), 0);
  }
  for (const bad of ["742", "748", "749", "750", "catalog"]) {
    const db = provider({ target: access, initial: access.versions, bad });
    await assert.rejects(
      verifySchema(accessConfig, db.fetcher),
      /receipt|catalog/u,
    );
    assert.equal(db.writes(), 0);
  }
});

test("a lost 750 response is reconciled exactly once without replaying writes", async () => {
  const db = provider({ target: access, lost: true });
  const result = await applyForwardMigrations(accessConfig, db.fetcher);
  assert.deepEqual(result.applied, [release750Head]);
  assert.equal(result.responseLost, true);
  assert.deepEqual(
    (await applyForwardMigrations(accessConfig, db.fetcher)).applied,
    [],
  );
  assert.equal(db.writes(), 1);
  const aborted = provider({ target: access, lost: true, rollback: true });
  await assert.rejects(
    applyForwardMigrations(accessConfig, aborted.fetcher),
    /reconciliation/u,
  );
  assert.equal(aborted.writes(), 1);
});
