import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { managedBackupDigest } from "./recovery-receipt.mjs";
import {
  verifyEnrollmentDrain,
  runOrganizationRelease,
  verifyOrganizationRehearsal,
  organizationReleaseConfig,
} from "./organization-cutover-release.mjs";

const source = "1".repeat(40);
const accepted = "2".repeat(40);
const backup = "2026-12-05T12:41:00.000Z";
const hash = managedBackupDigest(backup);
const predecessor = "dpl_old";
const input = {
  previousDeployment: predecessor,
  mode: "release",
  rehearsalRun: "123",
};
const env = {
  ORGANIZATION_CUTOVER: JSON.stringify(input),
  GITHUB_ACTIONS: "true",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_SHA: source,
  ACCEPTED_SHA: accepted,
  GITHUB_RUN_ID: "456",
  GITHUB_ACTOR: "owner",
  GITHUB_REPOSITORY: "riddhimanrana/lets-assist",
  GITHUB_REPOSITORY_ID: "713042374",
  SUPABASE_PROJECT_ID: "fotdmeakexgrkronxlof",
  PRODUCTION_DEPLOY_CONFIRMATION:
    "deploy-organization-permissions:fotdmeakexgrkronxlof",
  RECOVERY_CAPTURE_SHA256: hash,
  MANAGED_BACKUP_INSERTED_AT: backup,
  RECOVERY_CAPTURE_CONFIRMATION: `managed-backup-accepted:${source}:${hash}`,
  APPLICATION_WRITES_BLOCKED_CONFIRMATION: `pause-organization-enrollment:${source}`,
  EXTERNAL_WRITERS_CONFIRMATION: `external-enrollment-writers-held:${source}:${predecessor}`,
};
const config = organizationReleaseConfig(env);
test("release identity is stable between fresh runs, and binds to the expected alias", () => {
  assert.equal(
    config.releaseId,
    organizationReleaseConfig({ ...env, GITHUB_RUN_ID: "789" }).releaseId,
  );
  const other = "dpl_new";
  const b = organizationReleaseConfig({
    ...env,
    ORGANIZATION_CUTOVER: JSON.stringify({
      ...input,
      previousDeployment: other,
    }),
    EXTERNAL_WRITERS_CONFIRMATION: `external-enrollment-writers-held:${source}:${other}`,
  });
  assert.notEqual(config.releaseId, b.releaseId);
  for (const change of [
    { EXTERNAL_WRITERS_CONFIRMATION: "true" },
    { GITHUB_REF: "refs/heads/development" },
    { GITHUB_RUN_ATTEMPT: "2" },
    { HOSTED_ACCEPTANCE_WAIVER: "yes" },
    { SUPABASE_PROJECT_ID: "other" },
  ])
    assert.throws(() => organizationReleaseConfig({ ...env, ...change }));
});
test("drain requires zero unsettled deliveries and imports", () => {
  verifyEnrollmentDrain('{"pendingDeliveries":0,"openImports":0}');
  for (const result of [
    "{}",
    '{"pendingDeliveries":1,"openImports":0}',
    '{"pendingDeliveries":0,"openImports":1}',
  ])
    assert.throws(() => verifyEnrollmentDrain(result));
});
function harness(initial = "clean-740", serving = "predecessor") {
  let state = initial,
    kind = serving;
  const calls = [];
  const service = (name) => async () => {
    calls.push(name);
  };
  const states = {
    install: "guarded-740",
    apply: "guarded-741",
    reopen: "reopened-741",
  };
  const services = {
    verifyAuthority: service("authority"),
    verifyDevelopment: service("development"),
    verifyBackup: service("backup"),
    verifyDrain: service("drain"),
    waitForLegacyInvocations: service("wait"),
    record: () => {},
    database: async (op) => {
      calls.push(op);
      if (op !== "inspect") state = states[op];
      return { state };
    },
    hosting: {
      preflight: service("preflight"),
      current: async () => ({ kind, id: kind }),
      hold: async () => {
        kind = "held";
        calls.push("hold");
        return { id: kind };
      },
      retire: async () => {
        calls.push("retire");
        return { count: 2 };
      },
      verifyRetired: service("retired"),
      open: async () => {
        kind = "open";
        calls.push("open");
        return { id: kind };
      },
    },
  };
  return { calls, services };
}
test("release retires old routes and drains existing work before applying 741", async () => {
  const { calls, services } = harness();
  assert.deepEqual(await runOrganizationRelease(config, services), {
    state: "reopened-741",
    deployment: "open",
  });
  assert.deepEqual(
    calls.filter((x) =>
      [
        "hold",
        "retire",
        "wait",
        "drain",
        "install",
        "apply",
        "reopen",
        "open",
      ].includes(x),
    ),
    [
      "hold",
      "retire",
      "wait",
      "drain",
      "install",
      "drain",
      "apply",
      "drain",
      "reopen",
      "open",
    ],
  );
});
test("unknown database outcome keeps enrollment closed and can resume on a fresh run", async () => {
  const { calls, services } = harness("guarded-740", "held");
  const actual = services.database;
  services.database = async (op) => {
    if (op === "apply") throw Error("lost reply");
    return actual(op);
  };
  await assert.rejects(runOrganizationRelease(config, services), /lost reply/);
  assert.ok(!calls.includes("open"));
  const retry = harness("guarded-741", "held");
  await runOrganizationRelease(config, retry.services);
  assert.ok(!retry.calls.includes("apply"));
  assert.ok(retry.calls.includes("reopen"));
});
test("unavailable retirement prerequisites stop before closing enrollment", async () => {
  const { services, calls } = harness();
  services.hosting.preflight = async () => {
    throw Error("firewall unavailable");
  };
  for (const mode of ["plan", "release"]) {
    await assert.rejects(
      runOrganizationRelease({ ...config, mode }, services),
      /firewall unavailable/,
    );
  }
  assert.ok(!calls.includes("hold"));
});

test("failed admission or drain leaves all database transitions untouched", async () => {
  for (const gate of [
    "verifyRetired",
    "verifyDrain",
    "waitForLegacyInvocations",
  ]) {
    const { services, calls } = harness();
    const target = gate === "verifyRetired" ? services.hosting : services;
    target[gate] = async () => {
      throw Error("hold unverified");
    };
    await assert.rejects(
      runOrganizationRelease(config, services),
      /hold unverified/,
    );
    assert.ok(!calls.includes("install"));
  }
});
test("foreign schema and mismatched app cannot acquire or release a guard", async () => {
  for (const [schema, served] of [
    ["clean-741", "open"],
    ["guarded-741", "predecessor"],
    ["guarded-740", "open"],
  ]) {
    const { services, calls } = harness(schema, served);
    await assert.rejects(runOrganizationRelease(config, services));
    assert.ok(!calls.includes("hold"));
    assert.ok(!calls.includes("open"));
  }
});
test("a read-only plan and a verified completed release perform no writes", async () => {
  for (const [state, kind, mode] of [
    ["clean-740", "predecessor", "plan"],
    ["reopened-741", "open", "release"],
  ]) {
    const { services, calls } = harness(state, kind);
    await runOrganizationRelease({ ...config, mode }, services);
    assert.ok(
      !calls.some((x) =>
        ["hold", "open", "install", "apply", "reopen", "retire"].includes(x),
      ),
    );
  }
});
function rehearsalReceipt(rehearsed) {
  const ident = { id: 713042374 };
  const run = {
    id: 123,
    run_attempt: 1,
    repository: ident,
    head_repository: ident,
    head_branch: "development",
    display_title:
      "Rehearse organization cutover 11111111-2222-3333-4444-555555555555",
    head_sha: rehearsed,
    path: ".github/workflows/rehearse-organization-cutover.yml",
    event: "workflow_dispatch",
    status: "completed",
    conclusion: "success",
  };
  const job = {
    name: "Verify hosted organization cutover",
    run_id: 123,
    run_attempt: 1,
    head_sha: rehearsed,
    status: "completed",
    conclusion: "success",
  };
  return { run, job };
}
const read = (r, j) => async (path) =>
  path.includes("/jobs?") ? { total_count: 1, jobs: [j] } : r;
test("release requires an actual completed Development rehearsal job for the same source", async () => {
  const { run, job } = rehearsalReceipt(accepted);
  await verifyOrganizationRehearsal(read(run, job), config);
  const wrapper = {
    ...run,
    path: ".github/workflows/platform-hosted-development.yml",
  };
  const nested = {
    ...job,
    name: "Organization enrollment rehearsal / Verify hosted organization cutover",
  };
  await verifyOrganizationRehearsal(read(wrapper, nested), config);
  for (const [r, j] of [
    [wrapper, job],
    [run, nested],
    [{ ...wrapper, display_title: "Hosted platform attendance" }, nested],
    [wrapper, { ...job, name: "Hosted platform attendance" }],
    [{ ...run, head_sha: source }, job],
    [{ ...run, head_repository: { id: 1 } }, job],
    [run, { ...job, conclusion: "skipped" }],
    [run, { ...job, run_attempt: 2 }],
    [run, { ...job, run_id: 456 }],
    [
      { ...run, head_sha: "--all" },
      { ...job, head_sha: "--all" },
    ],
  ]) {
    await assert.rejects(verifyOrganizationRehearsal(read(r, j), config));
  }
});

test("reuses the hosted receipt only for an ancestor with identical rehearsal inputs", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "organization-rehearsal-tree-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const file = (path, value) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), value);
  };
  git("init", "-q");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "user.name", "Fixture");
  git("config", "commit.gpgsign", "false");
  const adapter = "scripts/production/organization-cutover-vercel-provider.mjs";
  const correctionFiles = [
    adapter,
    "scripts/production/organization-cutover-vercel-inventory.mjs",
    "scripts/production/organization-cutover-vercel-firewall.mjs",
    "scripts/production/organization-cutover-vercel.mjs",
    "scripts/production/organization-cutover-vercel.test.mjs",
    "scripts/production/organization-cutover-release.mjs",
    "scripts/production/organization-cutover-release.test.mjs",
  ];
  const criticalFiles = [
    "app/page.tsx",
    "lib/organization/enrollment-admission.ts",
    "supabase/migrations/20261203224247_require_active_organization_integration_access.sql",
    "scripts/production/organization-cutover-db.mjs",
    "scripts/hosted-development/organization-cutover-rehearsal.mjs",
    ".github/workflows/rehearse-organization-cutover.yml",
    "bun.lock",
  ];
  for (const path of [...correctionFiles, ...criticalFiles])
    file(path, "original\n");
  git("add", ".");
  git("commit", "-qm", "Seed fixture");
  const first = git("rev-parse", "HEAD");
  const gitlink = "lib/plugins/private";
  git("update-index", "--add", "--cacheinfo", `160000,${first},${gitlink}`);
  git("commit", "-qm", "Rehearsed");
  const rehearsed = git("rev-parse", "HEAD");
  const { run, job } = rehearsalReceipt(rehearsed);
  const verify = (candidate, receipt = job) =>
    verifyOrganizationRehearsal(read(run, receipt), {
      ...config,
      cwd,
      accepted: candidate,
    });
  // Commit index changes as children of the genuinely rehearsed commit.
  const candidate = () =>
    git("commit-tree", git("write-tree"), "-p", rehearsed, "-m", "Candidate");

  const newFiles = [
    "scripts/production/organization-cutover-child-origins.mjs",
    "scripts/production/organization-cutover-child-origins.test.mjs",
    "scripts/production/organization-cutover-host-health.mjs",
    "scripts/production/organization-cutover-host-health.test.mjs",
  ];
  for (const path of [...correctionFiles, ...newFiles])
    file(path, "corrected controller\n");
  git("add", ...correctionFiles, ...newFiles);
  const corrected = candidate();
  await verify(corrected);
  await assert.rejects(
    verify(corrected, { ...job, head_sha: corrected }),
    /lacks its completed cutover verification job/,
  );
  const sibling = git(
    "commit-tree",
    git("write-tree"),
    "-p",
    first,
    "-m",
    "Sibling",
  );
  await assert.rejects(verify(sibling), /ancestor/);

  const rejectDrift = async () => {
    await assert.rejects(verify(candidate()), /outside the rehearsed/);
    git("read-tree", corrected);
  };
  for (const path of criticalFiles) {
    file(path, "changed\n");
    git("add", path);
    await rejectDrift();
  }
  git("update-index", "--cacheinfo", `160000,${rehearsed},${gitlink}`);
  await rejectDrift();
  git("update-index", "--chmod=+x", adapter);
  await rejectDrift();
  git("update-index", "--chmod=+x", newFiles[0]);
  await rejectDrift();
  git(
    "update-index",
    "--cacheinfo",
    `120000,${git("rev-parse", `:${adapter}`)},${adapter}`,
  );
  await rejectDrift();
  git("rm", "--cached", "-q", adapter);
  await rejectDrift();
  const disguised = `${adapter}\nscripts/production/fake.mjs`;
  file(disguised, "unexpected\n");
  git("add", disguised);
  await rejectDrift();
  const empty = git("mktree");
  const newRoot = execFileSync("git", ["mktree"], {
    cwd,
    encoding: "utf8",
    input: `${git("ls-tree", corrected)}\n040000 tree ${empty}\tunexpected-dir\n`,
  }).trim();
  const addedTree = git(
    "commit-tree",
    newRoot,
    "-p",
    rehearsed,
    "-m",
    "Extra tree",
  );
  await assert.rejects(verify(addedTree), /outside the rehearsed/);
});
