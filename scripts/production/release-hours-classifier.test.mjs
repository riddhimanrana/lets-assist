import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import {
  classifierReleaseConfig,
  completedOrganizationOwner,
  verifyCompletedOrganizationRelease,
} from "./release-hours-classifier.mjs";
import { applyHoursClassifier } from "./hours-classifier-db.mjs";
import {
  classifierCatalogDigest,
  classifierFile,
  classifierIdentity,
  classifierSha256,
} from "./hours-classifier-catalog.mjs";
import { acceptedCatalogQuery } from "./app-release-catalog.mjs";
import {
  expectedVersions,
  productionRef,
  verifySchema,
} from "./app-release-checks.mjs";
import { managedBackupDigest } from "./recovery-receipt.mjs";
import { productionRunTarget } from "./production-run-authority.mjs";
import { historicalReleaseTestFixture } from "./historical-release-test-fixture.mjs";
import { prepareMigration } from "./forward-migration-release.mjs";
import { verifyPointsFirstSource } from "./points-first-rollout-plan.mjs";

const classifierVersion = classifierFile.slice(0, 14);
const releaseFixture = historicalReleaseTestFixture(classifierVersion);
process.once("exit", releaseFixture.dispose);
const cwd = releaseFixture.cwd;
const source = "a".repeat(40),
  predecessor = "b".repeat(40),
  owner = "c".repeat(64);
const at = "2026-12-06T11:00:00.123Z";
const env = {
  GITHUB_ACTIONS: "true",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_REPOSITORY: productionRunTarget.repository,
  GITHUB_WORKFLOW_REF: `${productionRunTarget.repository}/.github/workflows/deploy-forward-migrations.yml@refs/heads/main`,
  GH_TOKEN: "test",
  GITHUB_REPOSITORY_ID: String(productionRunTarget.repositoryId),
  GITHUB_RUN_ID: "543",
  GITHUB_ACTOR: "operator",
  SUPABASE_PROJECT_ID: productionRef,
  GITHUB_SHA: source,
  RELEASE_SHA: source,
  ACCEPTED_SHA: "d".repeat(40),
  CONFIRMATION: `apply-hours-classifier-742:${source}`,
  COMPLETED_741_RUN: "123",
  MANAGED_BACKUP_INSERTED_AT: at,
  RECOVERY_CAPTURE_CONFIRMATION: `managed-backup-accepted:${source}:${managedBackupDigest(at)}`,
};

test("the separate dispatch requires the accepted main source, its managed backup and no evidence waiver", () => {
  assert.equal(classifierReleaseConfig(env).recovery.insertedAt, at);
  for (const overrides of [
    { GITHUB_REF: "refs/heads/development" },
    { GITHUB_RUN_ATTEMPT: "2" },
    { GITHUB_REPOSITORY_ID: "1" },
    { SUPABASE_PROJECT_ID: "fixture" },
    { COMPLETED_741_RUN: "" },
    { RELEASE_SHA: predecessor },
    { CONFIRMATION: `apply-forward-migrations:${source}` },
    {
      RECOVERY_CAPTURE_CONFIRMATION: `recovery-capture-verified:${source}:${managedBackupDigest(at)}`,
    },
    { MANAGED_BACKUP_INSERTED_AT: "2026-12-06T12:00:00Z" },
    { PERFORMANCE_WAIVER_CONFIRMATION: "waive" },
    { LOCAL_VALIDATION_EVIDENCE: "{}" },
  ])
    assert.throws(() => classifierReleaseConfig({ ...env, ...overrides }));
  const workflow = parse(
    readFileSync(
      resolve(cwd, ".github/workflows/deploy-forward-migrations.yml"),
      "utf8",
    ),
  );
  const { migrate } = workflow.jobs;
  assert.equal(migrate.environment, "production");
  assert.equal(workflow.concurrency.group, "production-schema-deployment");
  const step = (name) => migrate.steps.find((item) => item.name === name);
  assert.equal(
    step("Apply the approved migration bytes once").if,
    "inputs.completed_741_run == ''",
  );
  assert.equal(
    step("Apply the reviewed online hours classifier after completed 741").if,
    "inputs.completed_741_run != ''",
  );
  assert.ok(
    migrate.steps.indexOf(step("Verify accepted source and CI")) <
      migrate.steps.indexOf(
        step("Apply the reviewed online hours classifier after completed 741"),
      ),
  );
});

test("only the successful first-attempt scoped release job on main can prove 741", async () => {
  const repository = {
    id: productionRunTarget.repositoryId,
    full_name: productionRunTarget.repository,
  };
  const run = {
    id: 123,
    repository,
    head_repository: repository,
    path: ".github/workflows/deploy-schema.yml",
    event: "workflow_dispatch",
    head_branch: "main",
    head_sha: predecessor,
    run_attempt: 1,
    status: "completed",
    conclusion: "success",
  };
  const steps = [
    "Run the release-owned organization cutover",
    "Confirm completed scoped release",
  ].map((name) => ({ name, status: "completed", conclusion: "success" }));
  const job = {
    name: "Apply scoped organization permissions",
    id: 901,
    run_id: 123,
    head_sha: predecessor,
    run_attempt: 1,
    status: "completed",
    conclusion: "success",
    steps,
  };
  const config = classifierReleaseConfig(env);
  const check = (
    overrides = {},
    jobs = [job],
    git = () => {},
    count = jobs.length,
  ) =>
    verifyCompletedOrganizationRelease(
      config,
      async (path) =>
        path === "/actions/runs/123"
          ? { ...run, ...overrides }
          : (assert.equal(
              path,
              "/actions/runs/123/attempts/1/jobs?per_page=100",
            ),
            { total_count: count, jobs }),
      git,
    );
  assert.equal(await check(), 901);
  for (const overrides of [
    { id: 124 },
    { path: ".github/workflows/rehearse-organization-cutover.yml" },
    { head_repository: { id: 2 } },
    { run_attempt: 2 },
    { head_branch: "development" },
    { conclusion: "failure" },
  ])
    await assert.rejects(check(overrides));
  for (const jobs of [
    [],
    [job, job],
    [{ ...job, steps: [] }],
    [{ ...job, steps: [steps[0], { ...steps[1], conclusion: "skipped" }] }],
    [{ ...job, head_sha: source }],
  ])
    await assert.rejects(check({}, jobs));
  await assert.rejects(
    check({}, [job], () => {
      throw new Error("not an ancestor");
    }),
  );
  await assert.rejects(check({}, [job], undefined, 101));
});

test("the database owner comes from the trusted prior job, including a successful reopened retry", () => {
  const line = (phase, id, state = "reopened-741") =>
    `2026-12-06T19:20:10.1234567Z ${JSON.stringify({ phase, releaseId: id, state, deployment: "dpl_Test" })}`;
  const readLog = (lines) =>
    completedOrganizationOwner(901, "test", () => lines.join("\n"));
  assert.equal(
    readLog([line("inspected", owner, "clean-740"), line("serving", owner)]),
    owner,
  );
  assert.equal(readLog([line("inspected", owner)]), owner);
  for (const lines of [
    [line("inspected", owner, "clean-740")],
    [line("reopen", owner)],
    [line("serving", owner), line("inspected", "d".repeat(64))],
    ["echo " + line("serving", owner)],
  ])
    assert.throws(() => readLog(lines));
});

test("the 742 controller reads ANSI-bearing 741 receipts on new and old GitHub CLIs", () => {
  const receipt = `2026-12-06T19:20:10.123Z ${JSON.stringify({
    phase: "serving",
    state: "reopened-741",
    deployment: "dpl_Test",
    releaseId: owner,
  })}`;
  for (const supportsFlag of [true, false]) {
    const calls = [];
    const read = (command, args, options) => {
      assert.equal(command, "gh");
      assert.deepEqual(options.stdio, ["ignore", "pipe", "pipe"]);
      assert.deepEqual(options.env, {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        GH_TOKEN: "fixture-token",
      });
      assert.equal(options.timeout, 30_000);
      assert.equal(options.maxBuffer, 4 * 1024 * 1024);
      calls.push(args);
      if (args.includes("--help"))
        return supportsFlag ? "--allow-escape-sequences[=true|false]" : "";
      if (args.includes("--allow-escape-sequences") !== supportsFlag)
        throw new Error("incompatible CLI option for this response");
      return `\u001b[0m log preamble\n${receipt}`;
    };
    assert.equal(completedOrganizationOwner(901, "fixture-token", read), owner);
    assert.deepEqual(calls, [
      ["api", "--help"],
      [
        "api",
        "--hostname",
        "github.com",
        ...(supportsFlag ? ["--allow-escape-sequences"] : []),
        "repos/riddhimanrana/lets-assist/actions/jobs/901/logs",
      ],
    ]);
  }
});

test("741 job log and CLI help failures suppress raw command output", () => {
  for (const failHelp of [true, false]) {
    const read = (_command, args) => {
      if (args.includes("--help") && !failHelp)
        return "--allow-escape-sequences";
      throw new Error("private raw process output");
    };
    assert.throws(
      () => completedOrganizationOwner(901, "fixture-token", read),
      {
        message: "The completed 741 job log could not be verified.",
      },
    );
  }
});

test("the accepted catalog delta is confined to one function and the maintenance and legacy online paths remain closed", () => {
  const versions = expectedVersions(cwd);
  const before = acceptedCatalogQuery("", versions.slice(0, -1)),
    after = acceptedCatalogQuery("", versions);
  const old = JSON.parse(
    readFileSync(resolve(cwd, "scripts/production/final-schema-741.json")),
  ).objects.find((row) => row.identity === classifierIdentity).digest;
  assert.equal(after, before.replace(old, classifierCatalogDigest));
  assert.throws(() => prepareMigration(cwd));
  assert.throws(() => verifyPointsFirstSource(cwd));
  assert.throws(() =>
    acceptedCatalogQuery("", [...versions, "20991231235900"]),
  );
});

test("a refused or lost mutation is reconciled once and an exact retry does not write", async () => {
  const config = { cwd, databaseUrl: null, organizationOwner: owner };
  for (const [states, expected] of [
    [["742"], "already-applied"],
    [["741", "742"], "reconciled"],
    [["741", "741"], null],
    [["unknown"], null],
  ]) {
    const snapshots = [...states];
    let writes = 0;
    const result = applyHoursClassifier(config, {
      read: () => snapshots.shift(),
      write: () => {
        writes++;
        throw new Error("uncertain");
      },
    });
    if (expected)
      assert.deepEqual(await result, {
        state: "verified-742",
        outcome: expected,
        migrationSha256: classifierSha256,
      });
    else await assert.rejects(result);
    assert.equal(writes, states[0] === "741" ? 1 : 0);
    assert.equal(snapshots.length, 0);
  }
});

test("a missing migration or modified bytes refuse before any database connection", async (t) => {
  const historical = historicalReleaseTestFixture("20261203224247");
  t.after(historical.dispose);
  const config = { cwd: historical.cwd, organizationOwner: owner };
  const check = async () => {
    let reads = 0;
    await assert.rejects(
      applyHoursClassifier(config, {
        read: () => {
          reads++;
        },
      }),
    );
    assert.equal(reads, 0);
  };
  await check();
  writeFileSync(
    resolve(historical.cwd, "supabase/migrations", classifierFile),
    "-- incorrect migration\n",
  );
  await check();
});

test("a newer migration refuses the 742 controller before any database access", async (t) => {
  const future = historicalReleaseTestFixture(classifierVersion);
  t.after(future.dispose);
  writeFileSync(
    resolve(future.cwd, "supabase/migrations/20991231235900_fixture.sql"),
    "-- synthetic follow-up migration\n",
  );
  const unexpectedAccess = () => assert.fail("Unexpected database access");
  await assert.rejects(
    applyHoursClassifier(
      { cwd: future.cwd, organizationOwner: owner },
      { read: unexpectedAccess, write: unexpectedAccess },
    ),
    /exactly the canonical 742 source/u,
  );
});

test("app release checks the persisted classifier bytes and the reopened 741 receipt", async () => {
  const versions = expectedVersions(cwd),
    config = { projectRef: productionRef, token: "test", cwd };
  for (const valid of [true, false]) {
    const provider = async (_url, options) => {
      const { query } = JSON.parse(options.body);
      if (query.includes("SELECT version::text FROM"))
        return Response.json(versions.map((version) => ({ version })));
      if (query.includes("AS csf_target_schema_verified"))
        return Response.json([{ csf_target_schema_verified: 1 }]);
      if (query.includes("cardinality(statements)")) {
        assert.match(query, /^BEGIN READ ONLY;/u);
        assert.ok(query.includes(classifierSha256));
        assert.ok(query.includes("organization-cutover:741:reopened:"));
        return Response.json([{ valid }]);
      }
      return Response.json([{ valid: true }]);
    };
    if (valid)
      assert.equal((await verifySchema(config, provider)).migrations, 742);
    else
      await assert.rejects(
        verifySchema(config, provider),
        /migration receipt/u,
      );
  }
});
