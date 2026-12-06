// From the clean accepted Development checkout, run with pinned Bun:
// bun --conditions=react-server scripts/hosted-development/organization-cutover-consent.mjs prepare|cleanup <owner-directory> <project-oauth-env-file>
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import {
  assertOwner,
  boundQueries,
  ensureBaseline,
  providerCli,
} from "./organization-cutover-branch.mjs";
import {
  bindPreparedFixture,
  checkBinding,
  testEmail,
  readPreparedConsent,
  readProductBindings,
} from "./organization-cutover-consent-state.mjs";
import { cleanupGoogleConsent } from "./organization-cutover-consent-provider.mjs";
import { createFixtures } from "./organization-cutover-fixtures.mjs";
import {
  verifyLease,
  verifyLeaseForCleanup,
} from "./organization-cutover-owner.mjs";
import { runOrganizationCutoverDb } from "../production/organization-cutover-db.mjs";

export { readPreparedConsent } from "./organization-cutover-consent-state.mjs";
export { withProductConsent } from "./organization-cutover-consent-provider.mjs";
const origin = "http://localhost:3000";
const callback = origin + "/api/google/oauth/callback";
export function selectOAuthEnvironment(input) {
  assert.ok(
    input.GOOGLE_REDIRECT_URI === callback &&
      /^[0-9]+-[\w-]+\.apps\.googleusercontent\.com$/u.test(
        input.GOOGLE_CLIENT_ID,
      ) &&
      input.GOOGLE_CLIENT_SECRET,
    "The project needs a configured Google client for its localhost:3000 callback.",
  );
  return {
    GOOGLE_CLIENT_ID: input.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: input.GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI: callback,
  };
}
const loginConfigurationMessage =
  "Set NEXT_PUBLIC_TURNSTILE_SITE_KEY in the private consent env file to the approved Development widget that allows localhost and matches the disposable branch's Supabase Auth CAPTCHA configuration.";

export function selectConsentAppEnvironment(input, branch) {
  const siteKey = input.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  // Supabase Auth verifies password-login tokens. The loopback Next app
  // needs only the public widget key, never the verifier's secret or a bypass.
  if (typeof siteKey !== "string" || !/^0x[A-Za-z0-9_-]{20,30}$/u.test(siteKey))
    throw new Error(loginConfigurationMessage);
  return {
    ...selectOAuthEnvironment(input),
    NEXT_PUBLIC_SITE_URL: origin,
    NEXT_PUBLIC_SUPABASE_URL: branch.url,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: siteKey,
  };
}

function save(path, data, exclusive = false) {
  const temp = path + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
  try {
    if (exclusive) linkSync(temp, path);
    else renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}
function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
function requireCheckout(sha) {
  assert.equal(
    git("rev-parse", "HEAD"),
    sha,
    "Check out the accepted Development commit.",
  );
  assert.equal(
    git("status", "--porcelain", "--untracked-files=normal"),
    "",
    "The rehearsal checkout contains uncommitted changes.",
  );
  assert.equal(
    git("-C", "lib/plugins/private", "rev-parse", "HEAD"),
    git("rev-parse", "HEAD:lib/plugins/private"),
  );
  assert.equal(
    realpathSync(process.cwd()),
    realpathSync(git("rev-parse", "--show-toplevel")),
  );
  for (const file of [
    ".env",
    ".env.local",
    ".env.development",
    ".env.development.local",
  ])
    assert.ok(
      !existsSync(file),
      "Use a clean rehearsal checkout without implicit Next.js environment files.",
    );
}
function signalApp(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}
async function serve(dir, prepared, appEnvironment, started) {
  assert.ok(
    !existsSync(join(dir, "branch-removal-started.json")) &&
      !existsSync(join(dir, "google-cleanup-started.json")),
    "Cleanup already started.",
  );
  const socket = createServer();
  await new Promise((done, reject) =>
    socket.once("error", reject).listen(3000, "127.0.0.1", done),
  );
  await new Promise((done, reject) =>
    socket.close((error) => (error ? reject(error) : done())),
  );
  const { fixture: f, encryption } = prepared;
  const { branch } = f.consent;
  const consentEmail = testEmail(f.consentAccount);
  // Next loads implicit dotenv files from cwd; requireCheckout excludes them.
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    CI: "true",
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: branch.publishable,
    SUPABASE_SECRET_KEY: branch.service,
    EXPECTED_NON_PRODUCTION_SUPABASE_PROJECT_REF: started.branchRef,
    ENCRYPTION_KEY: encryption,
    EMAIL_TRANSPORT: "mailpit",
    MAILPIT_HOST: "127.0.0.1",
    MAILPIT_SMTP_PORT: "1025",
    MAILPIT_FROM_EMAIL: "rehearsal@local.test",
    ORGANIZATION_ENROLLMENT_MODE: "paused",
    ...appEnvironment,
  };
  const app = spawn(
    "node",
    [
      resolve("node_modules/next/dist/bin/next"),
      "dev",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3000",
    ],
    { env, detached: true, stdio: "ignore" },
  );
  let closed = false,
    stop = false;
  app.on("exit", () => {
    closed = true;
  });
  const finish = () => {
    stop = true;
  };
  process.on("SIGINT", finish);
  process.on("SIGTERM", finish);
  try {
    const settings = `/organization/${f.username}/settings?section=integrations`;
    const url = origin + "/login?redirect=" + encodeURIComponent(settings);
    for (let i = 0; i < 160; i++) {
      assert.ok(!closed && !stop, "The consent app stopped.");
      if (
        await fetch(origin + "/api/health", {
          signal: AbortSignal.timeout(2000),
        }).then(
          async (res) =>
            res.ok && (await res.json()).enrollmentMode === "paused",
          () => false,
        )
      )
        break;
      if (i === 159)
        throw new Error("The candidate did not confirm its health.");
      await delay(1000);
    }
    save(join(dir, "fixture-login.json"), {
      email: f.coordinator.email,
      password: f.coordinator.password,
    });
    console.info(
      `Open ${url}. Use the private fixture-login.json for the fictional administrator. Connect Calendar and Sheets using ${consentEmail}. The consent window closes after both callbacks settle.`,
    );
    let prompted = false;
    for (let i = 0; i < 360 && !stop && !closed; i++) {
      const bindings = await readProductBindings(f);
      const cal = bindings.organization_calendar,
        sheet = bindings.organization_sheets;
      if (cal && sheet) {
        checkBinding(
          cal,
          "https://www.googleapis.com/auth/calendar.app.created",
          consentEmail,
        );
        checkBinding(
          sheet,
          "https://www.googleapis.com/auth/drive.file",
          consentEmail,
        );
        if (
          [cal, sheet].some(
            (row) => !(Date.parse(row.expires) > Date.now() + 15 * 60000),
          )
        ) {
          if (!prompted)
            console.info(
              "Reconnect Calendar and Sheets in the fixture settings to renew their expiring test grants.",
            );
          prompted = true;
          await delay(5000);
          continue;
        }
        console.info(
          "Both organization-specific Google callbacks succeeded. Upload the private branch.json bundle and dispatch the hosted rehearsal.",
        );
        return;
      }
      await delay(5000);
    }
    throw new Error("Both Google consent callbacks have yet to settle.");
  } finally {
    process.off("SIGINT", finish);
    process.off("SIGTERM", finish);
    if (!closed) {
      const exited = once(app, "exit");
      signalApp(app.pid, "SIGTERM");
      await Promise.race([exited, delay(3000)]);
      if (!closed) {
        signalApp(app.pid, "SIGKILL");
        await exited;
      }
    }
    rmSync(join(dir, "fixture-login.json"), { force: true });
  }
}
async function main([op, arg, oauthPath]) {
  assert.ok(["prepare", "cleanup"].includes(op) && arg && oauthPath);
  const dir = realpathSync(arg),
    stat = lstatSync(dir);
  assert.ok(
    stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o077),
  );
  const bundlePath = join(dir, "branch.json"),
    bundle = JSON.parse(readFileSync(bundlePath, "utf8"));
  const owner = JSON.parse(readFileSync(join(dir, "receipt.json"), "utf8"));
  assert.equal(owner.sha, bundle.owner.sha);
  requireCheckout(owner.sha);
  const provider = assertOwner(owner.provider, owner.name);
  assertOwner(
    providerCli(["list"]).find((row) => row.id === provider.id),
    owner.name,
    provider,
  );
  const inspectLease = op === "cleanup" ? verifyLeaseForCleanup : verifyLease;
  const { branch } = inspectLease(
    {
      GITHUB_SHA: owner.sha,
      BRANCH_ID: provider.id,
      BRANCH_REF: provider.project_ref,
    },
    bundle,
  );
  const input = parseEnv(readFileSync(oauthPath, "utf8"));
  const appEnvironment =
    op === "prepare"
      ? selectConsentAppEnvironment(input, branch)
      : selectOAuthEnvironment(input);
  const lock = join(dir, "google-consent-active");
  mkdirSync(lock, { mode: 0o700 });
  try {
    if (!bundle.consentFixture && op === "prepare") {
      assert.ok(!existsSync(join(dir, "branch-removal-started.json")));
      const consentAccount = testEmail(
        execFileSync(
          "gh",
          [
            "variable",
            "get",
            "CUTOVER_GOOGLE_TEST_EMAIL",
            "--repo",
            "riddhimanrana/lets-assist",
            "--env",
            "platform-acceptance",
          ],
          { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
        ).trim(),
      );
      ensureBaseline(branch.databaseUrl, process.cwd());
      assert.equal(
        (
          await runOrganizationCutoverDb(
            "inspect",
            {
              cwd: process.cwd(),
              databaseUrl: branch.databaseUrl,
              releaseId: "0".repeat(64),
            },
            boundQueries(branch.databaseUrl),
          )
        ).state,
        "clean-740",
      );
      bundle.consentFixture = bindPreparedFixture(bundle, branch, {
        ...(await createFixtures(branch)),
        consentAccount,
      });
      save(bundlePath, bundle);
    }
    const prepared = await readPreparedConsent(bundle, branch);
    assert.ok(prepared, "The branch has no prepared consent fixture.");
    const { fixture: f } = prepared;
    const started = {
      branchId: provider.id,
      branchRef: provider.project_ref,
      sha: owner.sha,
      digest: f.consent.digest,
    };
    const marker = join(dir, "consent-started.json");
    if (op === "prepare") {
      let fresh = false;
      if (!existsSync(marker)) {
        save(marker, started, true);
        fresh = true;
      } else
        assert.deepEqual(JSON.parse(readFileSync(marker, "utf8")), started);
      if (existsSync(join(dir, "branch-removal-started.json")) && fresh) {
        save(join(dir, "google-cleanup.json"), { ...started, cleaned: true });
        throw new Error("Branch removal already started.");
      }
      await serve(dir, prepared, appEnvironment, started);
    } else {
      assert.deepEqual(JSON.parse(readFileSync(marker, "utf8")), started);
      if (!existsSync(join(dir, "google-cleanup-started.json")))
        save(join(dir, "google-cleanup-started.json"), started, true);
      Object.assign(process.env, appEnvironment);
      await cleanupGoogleConsent(f, testEmail(f.consentAccount));
      save(join(dir, "google-cleanup.json"), { ...started, cleaned: true });
      console.info("Google fixture cleanup verified for the run-owned branch.");
    }
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main(process.argv.slice(2)).catch((error) => {
    if (error.message === loginConfigurationMessage)
      console.error(loginConfigurationMessage);
    console.error(
      "Google consent operation did not complete. Check the private owner receipt, both fixture connections, and the localhost:3000 candidate before retrying. Keep the branch until Google cleanup is confirmed.",
    );
    process.exitCode = 1;
  });
}
