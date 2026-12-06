import assert from "node:assert/strict";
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
test("release requires an actual completed Development rehearsal job for the same source", async () => {
  const ident = { id: 713042374 };
  const run = {
    id: 123,
    run_attempt: 1,
    repository: ident,
    head_repository: ident,
    head_branch: "development",
    display_title:
      "Rehearse organization cutover 11111111-2222-3333-4444-555555555555",
    head_sha: accepted,
    path: ".github/workflows/rehearse-organization-cutover.yml",
    event: "workflow_dispatch",
    status: "completed",
    conclusion: "success",
  };
  const job = {
    name: "Verify hosted organization cutover",
    run_id: 123,
    run_attempt: 1,
    head_sha: accepted,
    status: "completed",
    conclusion: "success",
  };
  const read = (r, j) => async (path) =>
    path.includes("/jobs?") ? { total_count: 1, jobs: [j] } : r;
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
  ]) {
    await assert.rejects(verifyOrganizationRehearsal(read(r, j), config));
  }
});
