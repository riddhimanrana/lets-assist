import { readFileSync } from "node:fs";
import { ledgerDigest } from "../production/final-schema-manifest.mjs";
import { runDevelopmentCutover } from "./development-cutover.mjs";
import { expectedVersions } from "../production/app-release-checks.mjs";
import { historicalReleaseTestFixture } from "../production/historical-release-test-fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import {
  maintenanceTarget,
  selectMaintenanceLedger,
} from "../production/maintenance-preflight.mjs";
import { reviewedDevelopmentVersions } from "../production/reconciliation-ledgers.mjs";
import {
  developmentMaintenanceTarget,
  selectDevelopmentMaintenanceLedger,
  verifyDevelopmentMaintenance,
} from "./cutover-database.mjs";
import { controllerFixture } from "./cutover.fixture.mjs";

const historical = historicalReleaseTestFixture("20261020031605");
process.once("exit", historical.dispose);
const target = maintenanceTarget(historical.cwd);
const development = reviewedDevelopmentVersions(target);

test("Development accepts only its exact reviewed 729 history before the bound 740 target", () => {
  assert.equal(development.length, 729);
  assert.deepEqual(
    selectDevelopmentMaintenanceLedger(target, development, "before"),
    development,
  );
  assert.throws(() => selectMaintenanceLedger(target, development, "before"));
  assert.throws(() =>
    selectDevelopmentMaintenanceLedger(target, development, "target"),
  );
  assert.deepEqual(
    selectDevelopmentMaintenanceLedger(target, target, "target"),
    target,
  );
});

test("Development rejects partial, reordered, changed and differently targeted histories", () => {
  for (const observed of [
    development.slice(0, -1),
    [...development].reverse(),
    [...development.slice(0, -1), "20990101000000"],
    [...development.slice(0, -1), development[0]],
  ])
    assert.throws(() =>
      selectDevelopmentMaintenanceLedger(target, observed, "before"),
    );
  assert.throws(() =>
    selectDevelopmentMaintenanceLedger(
      [...target.slice(0, -1), "20990101000000"],
      development,
      "before",
    ),
  );
});

test("the accepted Development history still runs full maintenance catalog and posture checks", () => {
  const f = controllerFixture("prepare");
  let maintenanceSql;
  const result = verifyDevelopmentMaintenance(
    { ...f.config, cwd: historical.cwd },
    "before",
    (_url, sql) => {
      if (sql.includes("json_agg(version::text"))
        return JSON.stringify(development);
      maintenanceSql = sql;
      return "maintenance-preflight-verified";
    },
  );
  assert.equal(result.count, 729);
  assert.match(
    maintenanceSql,
    /^BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;/u,
  );
  assert.match(maintenanceSql, /FROM cron.job WHERE active/u);
  assert.match(maintenanceSql, /maintenance_write_block=on/u);
  assert.match(maintenanceSql, /publication_notification_deliveries/u);
  assert.throws(
    () =>
      verifyDevelopmentMaintenance(
        { ...f.config, cwd: historical.cwd },
        "before",
        (_url, sql) =>
          sql.includes("json_agg(version::text")
            ? JSON.stringify(development)
            : "invalid",
      ),
    /posture is not verified/u,
  );
});

test("750 maintenance requires the full 749 predecessor and the exact final ledger", (t) => {
  const fixture = historicalReleaseTestFixture("20261219022737");
  t.after(fixture.dispose);
  const current = expectedVersions(fixture.cwd);
  const predecessor = current.slice(0, -1);
  const f = controllerFixture("prepare");
  const verify = (mode, applied) =>
    verifyDevelopmentMaintenance(
      { ...f.config, cwd: fixture.cwd },
      mode,
      (_url, sql) => {
        if (sql.includes("json_agg(version::text"))
          return JSON.stringify(applied);
        assert.match(sql, /FROM cron.job WHERE active/u);
        assert.match(sql, /maintenance_write_block=on/u);
        assert.match(sql, /publication_notification_deliveries/u);
        return "maintenance-preflight-verified";
      },
    );
  assert.equal(verify("before", predecessor).count, 749);
  assert.equal(verify("target", current).count, 750);
  assert.throws(() => verify("before", current));
  assert.throws(() => verify("before", predecessor.slice(0, -1)));
  assert.throws(() => verify("target", predecessor));
  assert.throws(() => verify("before", predecessor.toReversed()));
});

test("750 uses the reviewed source bytes and leaves the historical controller frozen", (t) => {
  const fixture = historicalReleaseTestFixture("20261219022737");
  t.after(fixture.dispose);
  assert.throws(() => maintenanceTarget(fixture.cwd), /migration bytes/u);
  assert.equal(developmentMaintenanceTarget(fixture.cwd).length, 750);
  for (const changed of [
    "20261203224247",
    "20261215100108",
    "20261219022737",
  ]) {
    assert.throws(
      () =>
        developmentMaintenanceTarget(fixture.cwd, (file) =>
          file.includes(changed)
            ? Buffer.concat([readFileSync(file), Buffer.from("-- changed")])
            : readFileSync(file),
        ),
      /reviewed bytes/u,
    );
  }
});

test("the 750 Development controller checks 749 before a hold and reopens only on 750", async (t) => {
  const fixture = historicalReleaseTestFixture("20261219022737");
  t.after(fixture.dispose);
  const current = expectedVersions(fixture.cwd);
  function controller(phase, count, activeCron = 0) {
    const f = controllerFixture(phase);
    f.config.cwd = fixture.cwd;
    f.receipt.targetDigest = ledgerDigest(current);
    f.dependencies.query = (url, sql) => {
      if (sql.includes("json_agg(version::text"))
        return JSON.stringify(current.slice(0, count));
      if (sql.includes("'inspectionCatalog'"))
        return JSON.stringify({ ...JSON.parse(f.query(url, sql)), activeCron });
      return f.query(url, sql);
    };
    return f;
  }
  for (const [count, jobs] of [
    [748, 0],
    [750, 0],
    [749, 1],
  ]) {
    const f = controller("prepare", count, jobs);
    await assert.rejects(runDevelopmentCutover(f.config, f.dependencies));
    assert.deepEqual(f.state.writes, []);
    assert.equal(f.state.alias, "dpl_Prior");
    assert.equal(f.state.domain, "development");
  }
  const start = controller("prepare", 749);
  const receipt = await runDevelopmentCutover(start.config, start.dependencies);
  assert.equal(receipt.phase, "prepared");
  assert.equal(receipt.schema.count, 749);
  assert.equal(start.state.blocked, true);
  const stale = controller("complete", 749);
  await assert.rejects(runDevelopmentCutover(stale.config, stale.dependencies));
  assert.equal(stale.state.blocked, true);
  const end = controller("complete", 750);
  const complete = await runDevelopmentCutover(end.config, end.dependencies);
  assert.equal(complete.phase, "completed");
  assert.equal(complete.schema.count, 750);
  assert.equal(end.state.blocked, false);
  assert.equal(end.state.retention, true);
});
