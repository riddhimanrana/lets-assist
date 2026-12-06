import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { createFixtureSessions } from "./organization-cutover-fixture-auth.mjs";
import { verifyLease } from "./organization-cutover-owner.mjs";
import {
  boundQueries,
  ensureBaseline,
  legacySha,
  verifyDispatch,
} from "./organization-cutover-branch.mjs";
import {
  branchRelay,
  candidateOrigin,
  legacyOrigin,
  startApp,
  verifyLegacyClosed,
} from "./organization-cutover-http.mjs";
import {
  createFixtures,
  verifyGuard,
  verifyInactive,
} from "./organization-cutover-fixtures.mjs";
import {
  readPreparedConsent,
  withProductConsent,
} from "./organization-cutover-consent.mjs";
import {
  guardedTraffic,
  legacyDrain,
  pausedInvitation,
  reopenedTraffic,
} from "./organization-cutover-journeys.mjs";
import { runOrganizationCutoverDb } from "../production/organization-cutover-db.mjs";

const env = process.env;
const cwd = process.cwd();
const old = resolve(cwd, "../legacy");
const git = (dir, ...args) =>
  execFileSync("git", args, {
    cwd: dir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
function assertSource(dir, sha) {
  assert.equal(git(dir, "rev-parse", "HEAD"), sha);
  assert.equal(
    git(resolve(dir, "lib/plugins/private"), "rev-parse", "HEAD"),
    git(dir, "rev-parse", "HEAD:lib/plugins/private"),
  );
}

let phase = "source";
function stage(name) {
  phase = name;
  console.info(`Checking ${name}.`);
}
function report(status, label) {
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(env.GITHUB_STEP_SUMMARY, `- ${status} — ${label}\n`);
}
async function scenario(resource, branch, prepared) {
  stage("hosted 740 baseline");
  if (!prepared) ensureBaseline(branch.databaseUrl, cwd);
  const releaseId = createHash("sha256")
    .update(
      JSON.stringify([
        env.GITHUB_SHA,
        legacySha,
        resource.id,
        resource.project_ref,
      ]),
    )
    .digest("hex");
  const db = async (operation, expected) => {
    const result = await runOrganizationCutoverDb(
      operation,
      { cwd, databaseUrl: branch.databaseUrl, releaseId },
      boundQueries(branch.databaseUrl),
    );
    assert.equal(result.state, expected);
  };
  await db("inspect", "clean-740");
  report(
    "Passed",
    "Exact 740 baseline on the provider-owned disposable branch",
  );
  stage("fictional organization and attendance fixtures");
  const f = prepared?.fixture ?? (await createFixtures(branch));
  const relay = await branchRelay(branch.url);
  const config = {
    branch,
    relay,
    ref: resource.project_ref,
    cron: randomBytes(32).toString("hex"),
    encryption: prepared?.encryption ?? randomBytes(32).toString("hex"),
  };
  process.env.ENCRYPTION_KEY = config.encryption;
  let browser, legacy, candidate, sessions;
  let googleVerified = false;
  try {
    stage("runner-owned applications");
    browser = await chromium.launch();
    sessions = createFixtureSessions(branch, f, browser);
    legacy = await startApp(old, legacyOrigin, null, config);
    candidate = await startApp(cwd, candidateOrigin, "paused", config);
    stage("legacy request and Mailpit settlement");
    await legacyDrain(sessions, f, relay);
    await legacy.close();
    legacy = null;
    await verifyLegacyClosed();
    report(
      "Passed",
      "Legacy membership and SMTP settlement across the admission cutoff on runner HTTP. The isolated Mailpit inbox accepted one message.",
    );
    stage("guarded 740");
    await db("install", "guarded-740");
    await verifyGuard(f);
    await guardedTraffic(sessions, f);
    report(
      "Passed",
      "740 membership hold, provider-verified fictional sessions on the candidate, UI attendance, hosted Storage upload, deferred invitation and preserved staff link",
    );
    stage("guarded 741");
    await db("apply", "guarded-741");
    await verifyGuard(f);
    report(
      "Passed",
      "Exact 741 ledger and catalog with the same scoped database hold",
    );
    stage("opted-in Sheets and Calendar");
    if (!prepared || !env.CUTOVER_GOOGLE_TEST_EMAIL) {
      report(
        "Unverified",
        "The fixture needs both Google connections through organization settings.",
      );
    } else {
      try {
        await withProductConsent(
          env,
          f,
          (verify) => verify(candidateOrigin, config.cron),
          (status, label) => {
            report(status, label);
            console.info(`${status} — ${label}`);
          },
        );
        googleVerified = true;
        report(
          "Passed",
          "Opted-in app workers, hosted DB receipts, live test-account Sheets and Calendar readbacks and cleanup",
        );
      } catch {
        report(
          "Failed",
          "Opted-in Google fixtures, worker results, provider readback or cleanup",
        );
        console.error(
          "Live Google fixture, worker, readback or cleanup failed.",
        );
      }
    }
    stage("clean 741 with enrollment still paused");
    await db("reopen", "reopened-741");
    await db("inspect", "reopened-741");
    await pausedInvitation(sessions, f);
    await candidate.close();
    candidate = null;
    candidate = await startApp(cwd, candidateOrigin, "open", config);
    stage("reopened application, cancellation race and retry");
    await reopenedTraffic(sessions, f, relay);
    await verifyInactive(sessions, f);
    report(
      "Passed",
      "Reopened UI invitation, duplicate retry and cancellation race, authenticated continuation of the saved staff invitation and inactive admin refusal",
    );
    if (!googleVerified) {
      stage("unverified Google worker evidence");
      throw new Error("Google verification incomplete.");
    }
  } finally {
    // Independently close runner resources. Supabase removal belongs to the local owner.
    const cleanup = await Promise.allSettled([
      browser?.close(),
      sessions?.close(),
      legacy?.close(),
      candidate?.close(),
      relay.close(),
    ]);
    assert.ok(
      cleanup.every((step) => step.status === "fulfilled"),
      "Runner application cleanup failed.",
    );
  }
}
try {
  verifyDispatch(env);
  assertSource(cwd, env.GITHUB_SHA);
  assertSource(old, legacySha);
  git(
    cwd,
    "merge-base",
    "--is-ancestor",
    "ff669c9635d51035af35a3627765a90ce704fef3",
    "HEAD",
  );
  const bundle = JSON.parse(env.CUTOVER_BRANCH_BUNDLE);
  delete env.CUTOVER_BRANCH_BUNDLE;
  const { branch, resource } = verifyLease(env, bundle);
  const prepared = await readPreparedConsent(bundle, branch);
  await scenario(resource, branch, prepared);
  stage("final source and evidence");
  assertSource(cwd, env.GITHUB_SHA);
  appendFileSync(env.GITHUB_OUTPUT, `verified_sha=${env.GITHUB_SHA}\n`);
  console.info(
    "Verified the hosted Supabase branch, runner-hosted Next applications, local SMTP test inbox, and test-account Google Sheets and Calendar. Runner and Google cleanup completed. The local owner verifies Supabase removal separately.",
  );
} catch {
  // Provider, command, DB and browser errors may contain tokens or row values.
  report("Failed", phase);
  console.error(
    `Organization cutover rehearsal did not pass at ${phase}. No acceptance was published.`,
  );
  process.exitCode = 1;
}
