import { historicalReleaseTestFixture } from "./historical-release-test-fixture.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { localValidationChecks } from "./local-validation-evidence.mjs";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { after, test } from "node:test";
import {
  expectedVersions,
  productionRef,
  performanceWaiver,
  localValidationOverride,
  readJson,
  requireSha,
  ReleaseCheckError,
  safeFailureMessage,
  verifyAcceptance,
  verifyLedger,
  verifyQualityRuns,
  selectQualityChecks,
  verifySchema,
  verifySource,
} from "./app-release-checks.mjs";
import { smoke, validateStatus } from "./app-release-smoke.mjs";

const historicalFixture = historicalReleaseTestFixture();
after(historicalFixture.dispose);

const sha = "a".repeat(40);
test("release diagnostics expose only controller-owned failure messages", () => {
  assert.equal(
    safeFailureMessage(new ReleaseCheckError("Invalid release SHA.")),
    "Invalid release SHA.",
  );
  assert.doesNotMatch(
    safeFailureMessage(new Error("private provider payload")),
    /private provider payload/u,
  );
  assert.doesNotMatch(
    safeFailureMessage({ message: "private token" }),
    /private token/u,
  );
});
const repository = "example/application";
const trustedStatus = {
  context: "platform-hosted-development-functional",
  state: "success",
  creator: { login: "github-actions[bot]" },
  target_url: `https://github.com/${repository}/actions/runs/42`,
};
const trustedRun = {
  id: 42,
  path: ".github/workflows/platform-hosted-development.yml",
  head_sha: sha,
  head_branch: "development",
  repository: { full_name: repository },
  head_repository: { full_name: repository },
  status: "completed",
  conclusion: "success",
  event: "workflow_dispatch",
};
const statusBody = () => ({
  version: sha,
  environment: "production",
  deep: true,
  checks: [
    { name: "environment", state: "pass", critical: true },
    { name: "database", state: "pass", critical: true },
    { name: "tables-deep", state: "pass", critical: false },
    {
      name: "workers",
      details: {
        csfWorkbookRefresh: false,
        csfImportCommit: false,
        csfCommunications: false,
        csfScheduledPostPublisher: false,
        csfPublicationNotifications: false,
      },
    },
  ],
});

test("release SHA accepts only a full lowercase commit", () => {
  assert.equal(requireSha(sha), sha);
  for (const value of [
    "main",
    "HEAD",
    "-h",
    sha.toUpperCase(),
    "a".repeat(39),
    undefined,
  ]) {
    assert.throws(() => requireSha(value));
  }
});

test("hosted platform acceptance is tied to trusted workflow, source, and repository", () => {
  verifyAcceptance(trustedStatus, trustedRun, sha, repository);
  assert.throws(() =>
    verifyAcceptance(
      { ...trustedStatus, context: "csf-hosted-development-acceptance" },
      trustedRun,
      sha,
      repository,
    ),
  );
  assert.throws(() =>
    verifyAcceptance(
      { ...trustedStatus, context: "csf-hosted-development-functional" },
      trustedRun,
      sha,
      repository,
    ),
  );
  for (const patch of [
    { head_sha: "b".repeat(40) },
    { conclusion: "failure" },
    { status: "in_progress" },
    { path: ".github/workflows/other.yml" },
    { path: ".github/workflows/csf-hosted-development-acceptance.yml" },
    { head_branch: "main" },
    { event: "pull_request" },
    { head_repository: { full_name: "fork/application" } },
  ]) {
    assert.throws(() =>
      verifyAcceptance(
        trustedStatus,
        { ...trustedRun, ...patch },
        sha,
        repository,
      ),
    );
  }
  assert.throws(() =>
    verifyAcceptance(
      { ...trustedStatus, creator: { login: "operator" } },
      trustedRun,
      sha,
      repository,
    ),
  );
  assert.throws(() =>
    verifyAcceptance(
      { ...trustedStatus, target_url: "https://untrusted.test/42" },
      trustedRun,
      sha,
      repository,
    ),
  );
});

test("latest trusted quality and database checks must both succeed", () => {
  const runs = ["full-quality", "db-replay-validation"].map((name, id) => ({
    name,
    id,
    status: "completed",
    conclusion: "success",
    app: { slug: "github-actions" },
  }));
  verifyQualityRuns(runs);
  verifyQualityRuns([
    ...runs,
    { ...runs[0], name: "pr-quality", id: 200, conclusion: "failure" },
  ]);
  assert.throws(() =>
    verifyQualityRuns(
      runs.map((run) => ({
        ...run,
        name: run.name === "full-quality" ? "quality" : run.name,
      })),
    ),
  );
  assert.throws(() => verifyQualityRuns(runs.slice(0, 1)));
  assert.throws(() =>
    verifyQualityRuns([
      ...runs,
      { ...runs[0], id: 100, conclusion: "failure" },
      { ...runs[0], name: "pr-quality", id: 200, conclusion: "success" },
    ]),
  );
  assert.throws(() =>
    verifyQualityRuns(
      runs.map((run) => ({ ...run, app: { slug: "untrusted" } })),
    ),
  );
});

test("release checks pair the latest full run and ignore later PR database skips", () => {
  const check = (name, id, runId = 43, conclusion = "success") => ({
    name,
    id,
    status: "completed",
    conclusion,
    app: { slug: "github-actions" },
    details_url: `https://github.com/${repository}/actions/runs/${runId}/job/${id}`,
  });
  const full = [check("full-quality", 10), check("db-replay-validation", 11)];
  const pr = [
    check("pr-quality", 20, 44),
    check("db-replay-validation", 21, 44, "skipped"),
  ];
  assert.deepEqual(selectQualityChecks([...full, ...pr], repository), full);
  for (const conclusion of ["failure", "cancelled", "skipped"]) {
    assert.throws(
      () =>
        selectQualityChecks(
          [...full, ...pr, check("db-replay-validation", 22, 43, conclusion)],
          repository,
        ),
      /not successful/,
    );
    assert.throws(
      () =>
        selectQualityChecks(
          [
            ...full,
            check("full-quality", 30, 45, conclusion),
            check("db-replay-validation", 31, 45),
          ],
          repository,
        ),
      /not successful/,
    );
  }
  assert.throws(
    () =>
      selectQualityChecks(
        [
          ...full,
          { ...check("full-quality", 30, 45), status: "in_progress" },
          check("db-replay-validation", 31, 45),
        ],
        repository,
      ),
    /not successful/,
  );
  assert.throws(
    () =>
      selectQualityChecks([...full, check("full-quality", 30, 45)], repository),
    /same run/,
  );
  assert.throws(
    () =>
      selectQualityChecks(
        [
          ...full,
          {
            ...check("full-quality", 30),
            details_url: "https://untrusted.test/actions/runs/43/job/30",
          },
        ],
        repository,
      ),
    /trusted workflow/,
  );
  assert.throws(() => selectQualityChecks(pr, repository), /trusted workflow/);
});

test("rerunning an older workflow cannot replace a newer failed or unfinished run", () => {
  const check = (
    name,
    id,
    runId,
    conclusion = "success",
    status = "completed",
  ) => ({
    name,
    id,
    status,
    conclusion,
    app: { slug: "github-actions" },
    details_url: `https://github.com/${repository}/actions/runs/${runId}/job/${id}`,
  });
  const oldRerun = [
    check("full-quality", 100, 43),
    check("db-replay-validation", 101, 43),
  ];
  for (const [conclusion, status] of [
    ["failure", "completed"],
    [null, "in_progress"],
  ]) {
    assert.throws(
      () =>
        selectQualityChecks(
          [
            ...oldRerun,
            check("full-quality", 30, 45, conclusion, status),
            check("db-replay-validation", 31, 45),
          ],
          repository,
        ),
      /not successful/,
    );
  }
  const newer = [
    check("full-quality", 30, 45),
    check("db-replay-validation", 31, 45),
  ];
  assert.deepEqual(
    selectQualityChecks([...oldRerun, ...newer], repository),
    newer,
  );
});

test("source verification pins clean Git trees and the required CI workflow", async (t) => {
  const cwd = mkdtempSync(resolve(tmpdir(), "csf-app-source-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "--initial-branch=main");
  git("config", "user.name", "Fictional fixture");
  git("config", "user.email", "fixture@example.test");
  git("config", "commit.gpgsign", "false");
  const privateGitlink = "d".repeat(40);
  mkdirSync(resolve(cwd, "lib/plugins/private"), { recursive: true });
  git(
    "update-index",
    "--add",
    "--cacheinfo",
    `160000,${privateGitlink},lib/plugins/private`,
  );
  git("commit", "-m", "Accepted fixture");
  const acceptedSha = git("rev-parse", "HEAD");
  git("commit", "--allow-empty", "-m", "Release fixture");
  const releaseSha = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/main", releaseSha);
  git("update-ref", "refs/remotes/origin/development", acceptedSha);
  const config = {
    cwd,
    releaseSha,
    acceptedSha,
    repository,
    token: "fictional-token",
  };
  const report = "Synthetic sanitized check report. Exit status 0.";
  const evidenceReceipt = {
    schemaVersion: 1,
    kind: "operator-local-validation",
    releaseSha,
    acceptedSha,
    gitTree: git("rev-parse", "HEAD^{tree}"),
    privateGitlink,
    actor: "release-owner",
    issuedAt: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    changeRecord: `https://github.com/${repository}/issues/123`,
    checks: localValidationChecks.map((name) => ({
      name,
      exitCode: 0,
      completedAt: new Date(Date.now() - 2000).toISOString(),
      reportSha256: createHash("sha256").update(report).digest("hex"),
    })),
  };
  const evidence = JSON.stringify({
    receipt: evidenceReceipt,
    reports: Object.fromEntries(
      localValidationChecks.map((name) => [name, report]),
    ),
  });
  const localValidation = {
    evidence,
    confirmation: `deploy-with-local-validation:${releaseSha}:${acceptedSha}`,
    reason:
      "Release owner reviewed focused local regression results and waives hosted checks.",
    actor: "release-owner",
    runId: "12345",
  };
  const localFetcher = async (url) => {
    assert.ok(url.endsWith("/collaborators/release-owner/permission"));
    return Response.json({ permission: "write" });
  };
  const localReceipt = await verifySource(
    { ...config, localValidation },
    localFetcher,
  );
  assert.equal(
    localReceipt.localValidationOverride.evidence.privateGitlink,
    privateGitlink,
  );
  assert.match(
    localReceipt.localValidationOverride.localValidation,
    /test execution is not independently proven/u,
  );
  assert.ok(!JSON.stringify(localReceipt).includes(report));
  for (const badEvidence of [
    undefined,
    "",
    "not-json",
    JSON.stringify({ ...JSON.parse(evidence), reports: {} }),
    JSON.stringify({
      ...JSON.parse(evidence),
      receipt: { ...evidenceReceipt, gitTree: "e".repeat(40) },
    }),
    JSON.stringify({
      ...JSON.parse(evidence),
      receipt: { ...evidenceReceipt, privateGitlink: "e".repeat(40) },
    }),
    JSON.stringify({
      ...JSON.parse(evidence),
      receipt: {
        ...evidenceReceipt,
        expiresAt: new Date(Date.now() - 1).toISOString(),
      },
    }),
  ]) {
    let calls = 0;
    await assert.rejects(
      verifySource(
        {
          ...config,
          localValidation: { ...localValidation, evidence: badEvidence },
        },
        async () => {
          calls++;
          throw new Error("No provider call expected");
        },
      ),
      /evidence/u,
    );
    assert.equal(calls, 0);
  }

  assert.equal(
    localReceipt.localValidationOverride.hostedAcceptance,
    "waived, not passed",
  );
  assert.equal(
    localReceipt.localValidationOverride.remoteQuality,
    "waived, not passed",
  );
  assert.equal(
    localReceipt.localValidationOverride.remoteDatabaseReplay,
    "waived, not passed",
  );
  assert.equal(localReceipt.localValidationOverride.actor, "release-owner");
  assert.equal(localReceipt.localValidationOverride.runId, "12345");
  const originalNow = Date.now;
  try {
    await assert.rejects(
      verifySource({ ...config, localValidation }, async () => {
        Date.now = () => Date.parse(evidenceReceipt.expiresAt);
        return Response.json({ permission: "write" });
      }),
      /expired during permission/u,
    );
  } finally {
    Date.now = originalNow;
  }

  await assert.rejects(
    verifySource({ ...config, localValidation }, async () =>
      Response.json({ permission: "read" }),
    ),
    /write permission/,
  );
  await assert.rejects(
    verifySource({ ...config, token: "", localValidation }, localFetcher),
    /repository verification/,
  );
  await assert.rejects(
    verifySource(
      {
        ...config,
        releaseSha: "b".repeat(40),
        localValidation: {
          ...localValidation,
          confirmation: `deploy-with-local-validation:${"b".repeat(40)}:${acceptedSha}`,
        },
      },
      localFetcher,
    ),
    /Checkout SHA/,
  );
  git("update-ref", "refs/remotes/origin/main", acceptedSha);
  await assert.rejects(
    verifySource({ ...config, localValidation }, localFetcher),
  );
  git("update-ref", "refs/remotes/origin/main", releaseSha);
  git("update-ref", "-d", "refs/remotes/origin/development");
  await assert.rejects(
    verifySource({ ...config, localValidation }, localFetcher),
  );
  git("update-ref", "refs/remotes/origin/development", acceptedSha);
  let ciPatch = {};
  let splitCiRuns = false;
  const fetcher = async (url) => {
    if (url.endsWith("/status"))
      throw new Error("The combined-status endpoint omits the status creator.");
    if (url.endsWith("/statuses?per_page=100"))
      return Response.json([
        {
          ...trustedStatus,
          id: 1,
          context: "platform-hosted-development-functional",
        },
      ]);
    if (url.endsWith("/actions/runs/42"))
      return Response.json({ ...trustedRun, head_sha: acceptedSha });
    if (url.endsWith("/check-runs?per_page=100"))
      return Response.json({
        total_count: 2,
        check_runs: ["full-quality", "db-replay-validation"].map(
          (name, id) => ({
            name,
            id,
            status: "completed",
            conclusion: "success",
            app: { slug: "github-actions" },
            details_url: `https://github.com/${repository}/actions/runs/${splitCiRuns && id === 1 ? 44 : 43}/job/${id}`,
          }),
        ),
      });
    if (url.endsWith("/actions/runs/43"))
      return Response.json({
        ...trustedRun,
        id: 43,
        head_sha: acceptedSha,
        path: ".github/workflows/ci.yml",
        ...ciPatch,
      });
    throw new Error("Unexpected request");
  };
  const verified = await verifySource(config, fetcher);
  assert.equal(verified.releaseSha, releaseSha);
  assert.equal(verified.hostedAcceptance, "functional");
  assert.equal(verified.hostedPerformance, "not required; not attested");
  assert.equal(verified.performanceWaiver, null);
  splitCiRuns = true;
  await assert.rejects(verifySource(config, fetcher), /same run/);
  splitCiRuns = false;
  ciPatch = { event: "pull_request" };
  await assert.rejects(verifySource(config, fetcher), /Required CI run/);
  ciPatch = {};
  const waiver = {
    confirmation: `waive-csf-performance:${releaseSha}:${acceptedSha}`,
    reason: "Release owner accepts the measured hosted performance risk.",
    actor: "release-owner",
    runId: "12345",
  };
  await assert.rejects(
    verifySource({ ...config, localValidation, waiver }, localFetcher),
    /one release waiver/,
  );
  const waiverFetcher = async (url) => {
    if (url.endsWith("/statuses?per_page=100"))
      return Response.json([
        {
          ...trustedStatus,
          id: 1,
          context: "platform-hosted-development-functional",
        },
      ]);
    return fetcher(url);
  };
  await assert.rejects(
    verifySource({ ...config, waiver }, async (url) => {
      if (url.endsWith("/statuses?per_page=100"))
        return Response.json([
          {
            ...trustedStatus,
            id: 1,
            context: "csf-hosted-development-acceptance",
          },
        ]);
      return fetcher(url);
    }),
    /trusted run/,
  );
  for (const patch of [
    { state: "failure" },
    { creator: { login: "someone" } },
  ]) {
    await assert.rejects(
      verifySource({ ...config, waiver }, async (url) => {
        if (url.endsWith("/statuses?per_page=100"))
          return Response.json([
            {
              ...trustedStatus,
              id: 1,
              context: "platform-hosted-development-functional",
              ...patch,
            },
          ]);
        return waiverFetcher(url);
      }),
      /trusted hosted platform acceptance/,
    );
  }
  const waived = await verifySource({ ...config, waiver }, waiverFetcher);
  assert.equal(waived.performanceWaiver.hostedAcceptance, "waived, not passed");
  assert.equal(waived.performanceWaiver.reason, waiver.reason);
  assert.equal(waived.performanceWaiver.actor, waiver.actor);
  assert.equal(waived.performanceWaiver.runId, waiver.runId);

  const releaseWaiver = {
    ...waiver,
    confirmation: `waive-release-acceptance:${releaseSha}:${acceptedSha}`,
    reason: "Operator explicitly waives remote CI and hosted acceptance.",
  };
  let permissionReads = 0;
  const permissionFetcher = async (url) => {
    assert.ok(url.endsWith("/collaborators/release-owner/permission"));
    permissionReads++;
    return Response.json({ permission: "write" });
  };
  const releaseWaived = await verifySource(
    { ...config, waiver: releaseWaiver },
    permissionFetcher,
  );
  assert.equal(permissionReads, 1);
  assert.equal(releaseWaived.hostedAcceptance, "waived, not passed");
  assert.equal(
    releaseWaived.releaseAcceptanceWaiver.remoteCi,
    "waived, not passed",
  );
  assert.equal(releaseWaived.releaseAcceptanceWaiver.actor, "release-owner");
  assert.equal(releaseWaived.releaseAcceptanceWaiver.runId, "12345");
  assert.equal(releaseWaived.releaseAcceptanceWaiver.releaseSha, releaseSha);
  assert.equal(releaseWaived.releaseAcceptanceWaiver.acceptedSha, acceptedSha);
  assert.equal(releaseWaived.performanceWaiver, null);
  assert.equal(releaseWaived.localValidationOverride, null);
  assert.equal(
    "localValidation" in releaseWaived.releaseAcceptanceWaiver,
    false,
  );
  for (const patch of [
    { confirmation: releaseWaiver.confirmation + "x" },
    { confirmation: `waive-release-acceptance:${acceptedSha}:${releaseSha}` },
    { reason: "short" },
    { reason: " ".repeat(30) },
    { reason: "x".repeat(1001) },
    { actor: "" },
    { actor: "bad/actor" },
    { runId: "0" },
    { runId: "" },
  ]) {
    await assert.rejects(
      verifySource(
        { ...config, waiver: { ...releaseWaiver, ...patch } },
        permissionFetcher,
      ),
      /waiver needs/u,
    );
  }
  for (const permission of ["read", "triage", undefined]) {
    await assert.rejects(
      verifySource({ ...config, waiver: releaseWaiver }, async () =>
        Response.json({ permission }),
      ),
      /write permission/u,
    );
  }
  await assert.rejects(
    verifySource(
      { ...config, waiver: releaseWaiver, localValidation },
      permissionFetcher,
    ),
    /one release waiver/u,
  );
  await assert.rejects(verifySource(config, permissionFetcher));

  for (const patch of [
    { path: ".github/workflows/untrusted.yml" },
    { head_sha: releaseSha },
    { conclusion: "failure" },
    { head_repository: { full_name: "fork/application" } },
  ]) {
    ciPatch = patch;
    await assert.rejects(verifySource(config, fetcher));
    await assert.rejects(verifySource({ ...config, waiver }, waiverFetcher));
  }
  ciPatch = {};
  git("update-ref", "refs/remotes/origin/development", releaseSha);
  git("update-ref", "-d", "refs/remotes/origin/development");
  await assert.rejects(verifySource({ ...config, waiver }, waiverFetcher));
  git("update-ref", "refs/remotes/origin/development", acceptedSha);
  writeFileSync(resolve(cwd, "fixture.txt"), "fictional fixture");
  await assert.rejects(
    verifySource({ ...config, waiver: releaseWaiver }, permissionFetcher),
    /not clean/u,
  );
  await assert.rejects(verifySource(config, fetcher), /not clean/u);
  await assert.rejects(
    verifySource({ ...config, localValidation }, localFetcher),
    /not clean/u,
  );
  await assert.rejects(
    verifySource({ ...config, waiver }, waiverFetcher),
    /not clean/u,
  );
  git("add", "fixture.txt");
  git("commit", "-m", "Changed application fixture");
  const changedSha = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/main", changedSha);
  await assert.rejects(
    verifySource(
      {
        ...config,
        releaseSha: changedSha,
        waiver: {
          ...releaseWaiver,
          confirmation: `waive-release-acceptance:${changedSha}:${acceptedSha}`,
        },
      },
      permissionFetcher,
    ),
    /tree differs/u,
  );
  await assert.rejects(
    verifySource(
      {
        ...config,
        releaseSha: changedSha,
        localValidation: {
          ...localValidation,
          confirmation: `deploy-with-local-validation:${changedSha}:${acceptedSha}`,
        },
      },
      localFetcher,
    ),
    /tree differs/u,
  );

  await assert.rejects(
    verifySource({ ...config, releaseSha: changedSha }, fetcher),
    /tree differs/u,
  );
});

test("migration equality includes missing, unexpected, duplicate, and reordered entries", () => {
  const expected = ["20260101000000", "20260102000000"];
  verifyLedger(
    expected.map((version) => ({ version })),
    expected,
  );
  for (const actual of [
    expected.slice(0, 1),
    [...expected, expected[1]],
    [...expected].reverse(),
    [expected[0], "20260103000000"],
  ]) {
    assert.throws(() =>
      verifyLedger(
        actual.map((version) => ({ version })),
        expected,
      ),
    );
  }
});

test("schema verification uses only fixed read-only management requests", async () => {
  const cwd = historicalFixture.cwd;
  const versions = expectedVersions(cwd);
  const responses = [
    versions.map((version) => ({ version })),
    [{ csf_target_schema_verified: 1 }],
    [{ valid: true }],
    [{ valid: true }],
  ];
  const calls = [];
  const result = await verifySchema(
    { projectRef: productionRef, token: "fictional-token", cwd },
    async (url, options) => {
      calls.push({ url, options });
      return Response.json(responses.shift());
    },
  );
  assert.equal(result.migrations, versions.length);
  assert.equal(calls.length, 4);
  for (const [index, { url, options }] of calls.entries()) {
    assert.equal(
      url,
      `https://api.supabase.com/v1/projects/${productionRef}/database/query${index === 1 ? "" : "/read-only"}`,
    );
    if (index === 1) {
      assert.equal(JSON.parse(options.body).read_only, undefined);
      assert.match(
        JSON.parse(options.body).query,
        /^BEGIN READ ONLY;\nSET LOCAL search_path TO public, extensions;\nSELECT CASE WHEN \(SELECT CASE WHEN \(WITH\b/u,
      );
      assert.match(JSON.parse(options.body).query, /;\nCOMMIT;$/u);
    } else assert.equal(JSON.parse(options.body).read_only, true);
    assert.equal(options.redirect, "error");
    assert.match(
      JSON.parse(options.body)
        .query.replace(/^--.*$/gmu, "")
        .trim(),
      /^(SELECT\b|WITH\b|BEGIN READ ONLY;)/u,
    );
  }
  assert.match(
    JSON.parse(calls[1].options.body).query,
    /pg_get_constraintdef/u,
  );
  assert.match(
    JSON.parse(calls[1].options.body).query,
    /actual.digest IS DISTINCT FROM expected.digest/u,
  );
  await assert.rejects(
    verifySchema({ projectRef: "wrong-project", token: "x", cwd }, () => {
      throw new Error("must not call");
    }),
  );
});

test("owner catalog refusal stops without a writable fallback", async () => {
  const cwd = historicalFixture.cwd;
  const calls = [];
  await assert.rejects(
    verifySchema(
      { projectRef: productionRef, token: "fictional", cwd },
      async (url, options) => {
        calls.push({ url, options });
        return calls.length === 1
          ? Response.json(expectedVersions(cwd).map((version) => ({ version })))
          : new Response("private provider error", { status: 403 });
      },
    ),
    { message: "Release verification refused: HTTP 403." },
  );
  assert.equal(calls.length, 2);
  assert.match(JSON.parse(calls[1].options.body).query, /^BEGIN READ ONLY;/u);
});

test("catalog refusal and active write block stop deployment", async () => {
  const cwd = historicalFixture.cwd;
  for (const index of [1, 2, 3]) {
    const responses = [
      expectedVersions(cwd).map((version) => ({ version })),
      [{ csf_target_schema_verified: 1 }],
      [{ valid: true }],
      [{ valid: true }],
    ];
    responses[index] = [{ valid: false, csf_target_schema_verified: 0 }];
    await assert.rejects(
      verifySchema({ projectRef: productionRef, token: "x", cwd }, async () =>
        Response.json(responses.shift()),
      ),
    );
  }
});

test("transport errors never repeat provider content or follow redirects", async () => {
  await assert.rejects(
    readJson(
      "https://example.test",
      {},
      async () => new Response("private provider payload", { status: 403 }),
    ),
    { message: "Release verification refused: HTTP 403." },
  );
  await assert.rejects(
    readJson("https://example.test", {}, async () => {
      throw new Error("private credential");
    }),
    { message: "Release verification transport failed." },
  );
});

test("smoke requires exact source, healthy deep checks, and disabled workers", () => {
  validateStatus(statusBody(), sha);
  for (const patch of [
    { version: "b".repeat(40) },
    { environment: "preview" },
    { deep: false },
  ]) {
    assert.throws(() => validateStatus({ ...statusBody(), ...patch }, sha));
  }
  for (const key of Object.keys(statusBody().checks.at(-1).details)) {
    const status = statusBody();
    status.checks.at(-1).details[key] = true;
    assert.throws(() => validateStatus(status, sha));
  }
  const status = statusBody();
  status.checks[2].state = "fail";
  assert.throws(() => validateStatus(status, sha));
});

test("production smoke verifies the requested outreach setting", () => {
  for (const setting of ["true", "false"]) {
    const status = statusBody();
    const flags = status.checks.at(-1).details;
    assert.throws(() => validateStatus(status, sha, setting));
    flags.organizationOutreach = setting === "true";
    validateStatus(status, sha, setting);
    flags.organizationOutreach = !flags.organizationOutreach;
    assert.throws(() => validateStatus(status, sha, setting));
    validateStatus(status, sha, "");
  }
});

test("smoke checks login and refuses public protected-route content", async () => {
  const config = {
    origin: "https://fixture.vercel.app",
    expectedSha: sha,
    bypass: "fictional-bypass",
  };
  const responses = [
    Response.json(statusBody()),
    new Response("Login"),
    new Response(null, {
      status: 307,
      headers: { location: "/login?next=protected" },
    }),
  ];
  const result = await smoke(config, async (url, options) => {
    assert.equal(url.origin, config.origin);
    assert.equal(options.redirect, "manual");
    return responses.shift();
  });
  assert.equal(result.protectedRoute, "requires_authentication");
  await assert.rejects(smoke({ ...config, origin: "https://foreign.test" }));
  const invalid = [
    Response.json(statusBody()),
    new Response("Login"),
    new Response("Protected content"),
  ];
  await assert.rejects(smoke(config, async () => invalid.shift()));
});

test("app-only workflow cannot execute a migration or import command", () => {
  const workflow = readFileSync(
    resolve(import.meta.dirname, "../../.github/workflows/deploy-app-only.yml"),
    "utf8",
  );
  assert.doesNotMatch(
    workflow,
    /supabase db (push|reset|dump)|apply_migration|set-application-write-block|recovery_capture|PRODUCTION_READONLY_URL|csf_queue_import/u,
  );
  assert.equal(
    (workflow.match(/app-release-stage\.mjs create/gu) ?? []).length,
    1,
  );
  assert.doesNotMatch(workflow, /vercel@[^\s]+ (?:pull|build|deploy) /u);
  assert.ok(
    workflow.indexOf("Retain staged build identity") <
      workflow.indexOf("Wait for the existing staged build"),
  );
  assert.match(workflow, /group: production-schema-deployment/u);
  assert.match(workflow, /environment: production/u);
  assert.match(
    workflow,
    /name: Verify exact public alias and application[\s\S]*?VERCEL_AUTOMATION_BYPASS_SECRET: \$\{\{ secrets\.VERCEL_AUTOMATION_BYPASS_SECRET \}\}/u,
  );
  assert.match(workflow, /always\(\).*steps\.promote\.outcome/u);
  assert.ok(
    workflow.indexOf("Retain count-only recovery receipt") <
      workflow.indexOf("name: Promote staged application"),
  );
  assert.match(workflow, /ref: \$\{\{ inputs.release_sha \}\}/u);
  assert.doesNotMatch(workflow, /path:.*\.vercel\/output/u);
});

test("capture and recovery alias filters execute and refuse ambiguous targets", () => {
  const workflow = readFileSync(
    resolve(import.meta.dirname, "../../.github/workflows/deploy-app-only.yml"),
    "utf8",
  );
  const filters = [
    ...workflow.matchAll(/'(\[\.aliases\[\][\s\S]*?end)'/gu),
  ].map((match) => match[1]);
  assert.equal(filters.length, 2);
  const alias = {
    alias: "lets-assist.com",
    projectId: "prj_fixture",
    deploymentId: "dpl_fixture",
  };
  for (const filter of filters) {
    const run = (aliases) =>
      execFileSync("jq", ["-er", "--arg", "project", "prj_fixture", filter], {
        input: JSON.stringify({ aliases }),
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      }).trim();
    assert.equal(run([alias]), "dpl_fixture");
    for (const aliases of [
      [],
      [alias, alias],
      [{ ...alias, projectId: "prj_other" }],
      [{ ...alias, alias: "other.example.test" }],
      [{ ...alias, deploymentId: null }],
    ]) {
      assert.throws(() => run(aliases));
    }
  }
});

test("performance waiver is optional, exact and auditable", () => {
  const acceptedSha = "b".repeat(40);
  const valid = {
    confirmation: `waive-csf-performance:${sha}:${acceptedSha}`,
    reason: "Explicit release owner performance risk acceptance.",
    actor: "release-owner",
    runId: "12345",
  };
  assert.equal(performanceWaiver({}, sha, acceptedSha), null);
  for (const patch of [
    { confirmation: "" },
    { reason: "" },
    { reason: "short" },
    { reason: "x".repeat(1001) },
    { confirmation: `waive-csf-performance:${acceptedSha}:${sha}` },
    { actor: "" },
    { runId: "" },
  ])
    assert.throws(() =>
      performanceWaiver({ ...valid, ...patch }, sha, acceptedSha),
    );
});

test("local validation override is opt-in, exact and auditable", () => {
  const acceptedSha = "b".repeat(40);
  const valid = {
    confirmation: `deploy-with-local-validation:${sha}:${acceptedSha}`,
    reason: "Release owner reviewed focused local regression evidence.",
    evidence: "candidate-bound-envelope-validated-by-verifySource",
    actor: "release-owner",
    runId: "12345",
  };
  assert.equal(localValidationOverride({}, sha, acceptedSha), null);
  for (const patch of [
    { confirmation: "" },
    { reason: "" },
    { reason: "short" },
    { reason: "x".repeat(1001) },
    { confirmation: `deploy-with-local-validation:${acceptedSha}:${sha}` },
    { actor: "" },
    { actor: "../owner" },
    { runId: "" },
    { runId: "run" },
    { evidence: "" },
  ])
    assert.throws(() =>
      localValidationOverride({ ...valid, ...patch }, sha, acceptedSha),
    );
  for (const file of ["deploy-app-only.yml", "deploy-forward-migrations.yml"]) {
    const workflow = readFileSync(
      resolve(import.meta.dirname, "../../.github/workflows", file),
      "utf8",
    );
    assert.match(
      workflow,
      /LOCAL_VALIDATION_CONFIRMATION: \$\{\{ inputs.local_validation_confirmation \}\}/u,
    );
    assert.match(
      workflow,
      /LOCAL_VALIDATION_REASON: \$\{\{ inputs.local_validation_reason \}\}/u,
    );
    assert.match(
      workflow,
      /LOCAL_VALIDATION_EVIDENCE: \$\{\{ inputs.local_validation_evidence \}\}/u,
    );
    assert.match(workflow, /Recheck local evidence before provider mutation/u);
    if (file === "deploy-app-only.yml")
      assert.match(workflow, /Recheck local evidence before promotion/u);
    assert.match(
      workflow,
      /path: release\/\.artifacts\/source-verification.json/u,
    );
    assert.match(workflow, /environment: production/u);
  }
});
