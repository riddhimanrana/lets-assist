import { historicalReleaseTestFixture } from "./historical-release-test-fixture.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { acceptedCatalogQuery } from "./app-release-catalog.mjs";
import { expectedVersions } from "./app-release-checks.mjs";
import { ledgerDigest } from "./final-schema-manifest.mjs";
import { outreachHoursHoldApprovedMigrations } from "./forward-migration-allowlist.mjs";
import { prepareMigration } from "./forward-migration-release.mjs";
import {
  classifierCatalogDigest,
  classifierIdentity,
  classifierLedger,
} from "./hours-classifier-catalog.mjs";
import { migrationDigests } from "./migration-digests.mjs";
import { outreachHoursHoldLedger } from "./organization-access-catalog.mjs";

const fixture = historicalReleaseTestFixture("20261213223000");
process.once("exit", fixture.dispose);
const versions = expectedVersions(fixture.cwd);
const read = (name) => readFileSync(new URL(name, import.meta.url));
const previous = JSON.parse(read("./final-schema-741.json"));
const currentBytes = read("./final-schema-744.json");
const current = JSON.parse(currentBytes);

test("744 adds only the outreach objects and the hours hold claim", () => {
  assert.equal(versions.length, 744);
  assert.deepEqual(versions.slice(-2), ["20261209195215", "20261213223000"]);
  assert.equal(ledgerDigest(versions.slice(0, -2)), classifierLedger);
  assert.equal(current.ledger, ledgerDigest(versions));
  assert.equal(current.ledger, outreachHoursHoldLedger);
  assert.equal(current.inventory, previous.inventory);
  const before = new Map(
    previous.objects.map((row) => [row.identity, row.digest]),
  );
  before.set(classifierIdentity, classifierCatalogDigest);
  const after = new Map(
    current.objects.map((row) => [row.identity, row.digest]),
  );
  assert.deepEqual(
    [...before.keys()].filter((key) => !after.has(key)),
    [],
  );
  const added = [...after.keys()].filter((key) => !before.has(key));
  assert.equal(added.length, 19);
  for (const identity of added) assert.match(identity, /outreach/u, identity);
  assert.deepEqual(
    [...after].filter(
      ([identity, digest]) =>
        before.has(identity) && before.get(identity) !== digest,
    ),
    [[classifierIdentity, "fcde56ae5ed324b8faf573d1d29123ec"]],
  );
  assert.equal(
    createHash("sha256").update(currentBytes).digest("hex"),
    "abc632a011c524eeebb7640bf87f6dc82062af53286dfed25dca64c74aea11b6",
  );
});

test("744 registers its catalog and refuses a partial or extended ledger", () => {
  const sql = acceptedCatalogQuery("untrusted predecessor", versions);
  assert.ok(sql.includes("csf_target_schema_verified"));
  assert.ok(sql.includes("relation:app_private.outreach_deliveries"));
  assert.ok(sql.includes("fcde56ae5ed324b8faf573d1d29123ec"));
  assert.ok(!sql.includes("untrusted predecessor"));
  assert.throws(() => acceptedCatalogQuery("", versions.slice(0, -1)));
  assert.throws(() =>
    acceptedCatalogQuery("", [...versions, "20990101000000"]),
  );
});

test("the online tail applies both reviewed migrations after the classifier", () => {
  for (const [name, hash] of outreachHoursHoldApprovedMigrations) {
    const bytes = readFileSync(
      new URL(`../../supabase/migrations/${name}.sql`, import.meta.url),
    );
    assert.equal(createHash("sha256").update(bytes).digest("hex"), hash);
    assert.equal(migrationDigests[`${name}.sql`], hash);
  }
  const prepared = prepareMigration(fixture.cwd);
  assert.equal(prepared.prefix.length, 742);
  assert.equal(prepared.versions.length, 744);
  assert.ok(
    prepared.query.includes("'20261209195215','organization_event_outreach'"),
  );
  assert.ok(
    prepared.query.includes(
      "'20261213223000','hold_outside_schedule_hours_sessions'",
    ),
  );
  const applied = prepareMigration(fixture.cwd, readFileSync, versions);
  assert.equal(applied.prefix.length, 744);
  assert.throws(() =>
    prepareMigration(fixture.cwd, readFileSync, versions.slice(0, 741)),
  );
});
