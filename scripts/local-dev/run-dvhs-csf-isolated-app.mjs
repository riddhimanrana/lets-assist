#!/usr/bin/env node

/**
 * The isolated DVHS CSF app runner.
 *
 * `bun run dev -- --port 3000` was never a safe instruction for this path. It
 * starts Next in the operator's own environment: every provider key exported in
 * that shell, plus every key any repository `.env*` file declares, reaches the
 * server. On a stack whose entire premise is that it touches nothing real, that
 * is the wrong default in the worst place.
 *
 * This runner replaces it with three claims it can actually keep:
 *
 *   1. the child environment is built from a positive allowlist — `process.env`
 *      is never spread, so a provider key is absent because it was never copied
 *      rather than because someone remembered to delete it;
 *   2. every key the repository's `.env*` files declare is discovered through a
 *      real `@next/env` load in a sterile child process and explicitly shadowed
 *      unless it is one of the validated or generated local-safe values, so
 *      `.env.local` cannot smuggle a credential past the allowlist;
 *   3. the fixed app port 3000 is owned through one atomic per-user claim held
 *      for the child's lifetime, and released only by the process that can prove
 *      it took it.
 *
 * It never spawns `bun run dev`: Next is started directly through this Node
 * executable so there is no intermediate shell to re-read a profile.
 */

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CSF_APP_ENV_KEYS,
  CSF_ISOLATED_APP_PORT,
  inspectCsfIsolatedWorkDir,
  loadCsfIsolatedAppEnvironment,
} from "./dv-local-env.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..", "..");
const EGRESS_GUARD = path.join(SCRIPT_DIR, "cron-egress-guard.cjs");
const PLUGIN_APPLICATION_ROOT = path.join(
  REPO_ROOT,
  "lib/plugins/private/apps/csf",
);

export const APP_PORT = CSF_ISOLATED_APP_PORT;
export const APP_PORT_CLAIM_NAME = `app-port-${APP_PORT}`;

/**
 * The only host variables any isolated child inherits. Everything else is
 * absent because it was never copied.
 */
export const OS_RUNTIME_KEYS = [
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "TZ",
  "USER",
  "SHELL",
  "TERM",
];

/**
 * Every worker switch this repository currently reads, forced off. This is a
 * closed set on purpose: a new worker flag that is not listed here is a gap, and
 * scripts/local-dev/run-dvhs-csf-isolated-app.test.ts rediscovers the repository's
 * `*_ENABLED` flags and fails when one is missing.
 */
export const DISABLED_WORKER_ENV_KEYS = [
  "AUTO_PUBLISH_ENABLED",
  "RECURRING_PROJECTS_WORKER_ENABLED",
  "PROJECT_CANCELLATION_WORKER_ENABLED",
  "ORG_CALENDAR_SYNC_WORKER_ENABLED",
  "ORG_SHEET_SYNC_WORKER_ENABLED",
  "ORGANIZATION_OUTREACH_WORKER_ENABLED",
  "CSF_SHEET_WRITEBACK_ENABLED",
  "CSF_COMMUNICATIONS_WORKER_ENABLED",
  "CSF_WORKBOOK_WORKER_ENABLED",
  "CSF_IMPORT_WORKER_ENABLED",
  "CSF_SCHEDULED_POST_PUBLISHER_ENABLED",
  "CSF_OPERATIONAL_ALERTS_ENABLED",
  "PROJECT_FEEDBACK_WORKER_ENABLED",
  "PAPER_SIGNUP_NOTIFICATION_WORKER_ENABLED",
  "AI_MODERATION_WORKER_ENABLED",
  "CSF_PUBLICATION_NOTIFICATIONS_ENABLED",
  "PUBLIC_IMAGE_CLEANUP_ENABLED",
];

/**
 * Provider and hosted-runtime keys, always shadowed to the empty string whether
 * or not any `.env*` file declares them.
 *
 * Empty rather than deleted is deliberate. `@next/env` only applies a key from a
 * `.env*` file when that key is `undefined` in the initial environment, so an
 * explicitly empty value is what makes the file's value unreachable; deleting
 * the key would hand the decision straight back to `.env.local`.
 */
export const DISABLED_PROVIDER_ENV_KEYS = [
  // Resend
  "RESEND_API_KEY",
  "RESEND_WEBHOOK_SECRET",
  // Google: OAuth, Calendar, Drive, Sheets, Maps, Picker
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REDIRECT_URI",
  "GOOGLE_OAUTH_STATE_SECRET",
  "GOOGLE_CAP_ENVIRONMENT",
  "GOOGLE_CAP_CLIENT_IDS",
  "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY",
  "NEXT_PUBLIC_GOOGLE_PICKER_API_KEY",
  "SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID",
  "SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET",
  "SUPABASE_AUTH_EXTERNAL_GOOGLE_REDIRECT_URI",
  // Stripe
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "ORG_BILLING_TEST_CHECKOUT",
  "ORG_BILLING_STRIPE_TEST_KEY",
  "ORG_BILLING_STRIPE_TEST_WEBHOOK_SECRET",
  // PostHog
  "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN",
  // Turnstile — bypassed locally, so the real keys must not be present at all
  "TURNSTILE_SECRET_KEY",
  "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
  // Remote/hosted Supabase and the hosted-runtime markers the cron probe reads
  "NEXT_PUBLIC_REMOTE_SUPABASE_URL",
  "NEXT_PUBLIC_REMOTE_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_REMOTE_SUPABASE_PUBLISHABLE_KEY",
  "REMOTE_PREVIEW_USER_ID_MAP",
  "SUPABASE_ACCESS_TOKEN",
  "SUPABASE_PROJECT_ID",
  "SUPABASE_PROJECT_REF",
  "VERCEL",
  "VERCEL_ENV",
  "VERCEL_URL",
  "VERCEL_GIT_COMMIT_SHA",
  // OpenTelemetry exporters
  "OTEL_EXPORTER_OTLP_ENDPOINT",
  "OTEL_EXPORTER_OTLP_HEADERS",
];

const LOCAL_MAIL_FROM = "Let's Assist <no-reply@local.lets-assist.test>";
export const LOCAL_PLUGIN_APPLICATION_PORT = 3001;

/** Cron token keys, set only in the cron-probe child. */
const CRON_TOKEN_KEYS = [
  "CRON_TOKEN",
  "CRON_SECRET",
  "AUTO_PUBLISH_SECRET_TOKEN",
  "PROJECT_CANCELLATION_WORKER_SECRET_TOKEN",
  "ORG_CALENDAR_SYNC_WORKER_SECRET_TOKEN",
  "ORG_SHEET_SYNC_WORKER_SECRET_TOKEN",
  "ORGANIZATION_OUTREACH_WORKER_TOKEN",
  "CSF_COMMUNICATIONS_WORKER_SECRET_TOKEN",
  "CSF_SCHEDULED_POST_PUBLISHER_SECRET_TOKEN",
];

// ---------------------------------------------------------------------------
// Repository `.env*` discovery — a real @next/env load, in a sterile child.
// ---------------------------------------------------------------------------

// `@next/env` writes every parsed key into the *loading* process's environment,
// so discovering keys in-process would pollute the very environment this runner
// exists to keep clean. The child is given nothing but PATH and the selected
// NODE_ENV, and prints key names only — never a value.
const ENV_KEY_DISCOVERY_SOURCE = [
  'const { loadEnvConfig } = require("@next/env");',
  "const quiet = { info() {}, warn() {}, error() {} };",
  'const development = process.env.NODE_ENV !== "production";',
  "const { loadedEnvFiles } = loadEnvConfig(process.cwd(), development, quiet, true);",
  "const keys = new Set();",
  "for (const file of loadedEnvFiles) {",
  "  for (const key of Object.keys(file.env || {})) keys.add(key);",
  "}",
  'process.stdout.write([...keys].sort().join("\\n"));',
].join("\n");

/**
 * @param {string} [repoRoot]
 * @param {"development" | "production"} [serverMode]
 * @returns {string[]} every key any repository `.env*` file declares
 */
export function discoverRepositoryEnvFileKeys(
  repoRoot = REPO_ROOT,
  serverMode = "development",
) {
  if (serverMode !== "development" && serverMode !== "production") {
    throw new Error(`Unknown env-file discovery mode: ${serverMode}`);
  }
  // A real node, so the discovery resolves `@next/env` exactly the way the Next
  // server about to be started will.
  const result = spawnSync(
    resolveNodeExecutable(),
    ["-e", ENV_KEY_DISCOVERY_SOURCE],
    {
      cwd: repoRoot,
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        NODE_ENV: serverMode,
      },
      encoding: "utf8",
    },
  );

  if (result.error) throw result.error;
  if (result.status !== 0) {
    // Failing closed matters more here than anywhere else: an unproven
    // discovery means unproven shadowing, which means a `.env.local` value
    // could reach the child unnoticed.
    throw new Error(
      `Sterile @next/env discovery failed (exit ${result.status}); refusing to start an app whose .env* keys are unknown.`,
    );
  }

  return result.stdout
    .split("\n")
    .map((key) => key.trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Positive child environment
// ---------------------------------------------------------------------------

/**
 * One builder for both isolated children: the app runner and the eleven-route cron
 * harness. They differ only in what they are allowed to reach, never in how the
 * environment is constructed.
 *
 * @param {{
 *   mode: "isolated-app" | "cron-probe",
 *   appEnv: Record<string, string>,
 *   isolated: { basePort: number, apiPort: number, databasePort: number, smtpPort: number },
 *   port: number,
 *   ledgerPath: string,
 *   envFileKeys?: string[],
 *   secret?: string,
 *   probeMode?: string,
 *   workDirOverride?: string,
 *   serverMode?: "development" | "production",
 *   hostEnv?: Record<string, string | undefined>,
 * }} options
 */
export function buildIsolatedChildEnvironment(options) {
  const {
    mode,
    appEnv,
    isolated,
    port,
    ledgerPath,
    envFileKeys = [],
    secret,
    probeMode,
    workDirOverride,
    serverMode = "development",
    hostEnv = process.env,
  } = options;

  if (mode !== "isolated-app" && mode !== "cron-probe") {
    throw new Error(`Unknown isolated child environment mode: ${mode}`);
  }
  if (mode === "cron-probe" && (!secret || !probeMode)) {
    throw new Error(
      "The cron-probe child environment requires a run-scoped secret and probe mode.",
    );
  }
  if (serverMode !== "development" && serverMode !== "production") {
    throw new Error(`Unknown isolated browser server mode: ${serverMode}`);
  }

  /** @type {Record<string, string>} */
  const childEnv = {};

  for (const key of OS_RUNTIME_KEYS) {
    const value = hostEnv[key];
    if (typeof value === "string" && value !== "") childEnv[key] = value;
  }

  for (const key of CSF_APP_ENV_KEYS) {
    const value = appEnv[key];
    if (typeof value !== "string" || value === "") {
      throw new Error(`Validated isolated app environment is missing ${key}.`);
    }
    childEnv[key] = value;
  }
  // The decoy identity replaces exactly one value, so the phase that uses it
  // isolates the variable under test and nothing else.
  if (workDirOverride) childEnv.CSF_ISOLATED_WORK_DIR = workDirOverride;

  // Generated local-safe values. Every one of these is either a constant, a
  // loopback endpoint derived from the validated marker, or an explicit "off".
  childEnv.NODE_ENV = serverMode;
  childEnv.NEXT_TELEMETRY_DISABLED = "1";
  // Cron probes are terminated as soon as their one request completes. Sharing
  // their partially-written development output with a later browser server can
  // leave Webpack's module table inconsistent (for example, "undefined.call")
  // even though the database remains healthy. Keep the two process lifecycles
  // in separate, bounded directories.
  childEnv.NEXT_DIST_DIR =
    mode === "cron-probe"
      ? ".next-csf-isolated/cron-probe"
      : ".next-csf-isolated/browser-app";
  if (hostEnv.CSF_BROWSER_SKIP_BUILD_TYPECHECK === "1") {
    if (mode !== "isolated-app" || serverMode !== "production") {
      throw new Error(
        "CSF_BROWSER_SKIP_BUILD_TYPECHECK requires the isolated production browser app.",
      );
    }
    childEnv.CSF_BROWSER_SKIP_BUILD_TYPECHECK = "1";
  }
  childEnv.CSF_LOCAL_FIXTURE_MODE = "1";
  childEnv.PORT = String(port);
  childEnv.EMAIL_TRANSPORT = "mailpit";
  childEnv.EMAIL_FROM = LOCAL_MAIL_FROM;
  childEnv.MAILPIT_HOST = "127.0.0.1";
  childEnv.MAILPIT_SMTP_PORT = String(isolated.smtpPort);
  childEnv.MAILPIT_FROM_EMAIL = LOCAL_MAIL_FROM;
  childEnv.TURNSTILE_BYPASS = "true";
  childEnv.NEXT_PUBLIC_TURNSTILE_BYPASS = "true";
  childEnv.DV_TABROOM_LIVE = "0";
  childEnv.PLUGIN_APPLICATION_LOCAL_URL = `http://127.0.0.1:${LOCAL_PLUGIN_APPLICATION_PORT}`;
  for (const key of DISABLED_WORKER_ENV_KEYS) childEnv[key] = "false";

  // Guard wiring, shared by both children.
  childEnv.CRON_EGRESS_LEDGER = ledgerPath;
  childEnv.NODE_OPTIONS = `--require ${EGRESS_GUARD}`;
  // The isolated Mailpit port is always *declared* as SMTP. Only the app runner
  // then permits it; the cron harness leaves it refused, so "the mail went to
  // Mailpit" can never stand in for "no provider was contacted".
  childEnv.CRON_EGRESS_SMTP_PORTS = String(isolated.smtpPort);
  if (mode === "isolated-app") {
    // The status endpoint requires a cron secret in production mode. Give the
    // provider-disabled browser app a fresh local-only value so its health
    // check reflects the healthy isolated database instead of reporting a
    // configuration outage. No worker is enabled and the value is never
    // inherited from the operator or a repository env file.
    childEnv.CRON_SECRET = randomBytes(32).toString("hex");
    childEnv.ATTENDANCE_CHALLENGE_SECRET = randomBytes(32).toString("hex");
    childEnv.CRON_EGRESS_ALLOWED_SMTP_PORTS = String(isolated.smtpPort);
    // Loopback Supabase, loopback database, loopback Mailpit, and the local app.
    // Nothing else, not even another loopback port.
    childEnv.CRON_EGRESS_ALLOWED_LOOPBACK_PORTS = [
      isolated.apiPort,
      isolated.databasePort,
      isolated.smtpPort,
      port,
      LOCAL_PLUGIN_APPLICATION_PORT,
    ].join(",");
  }

  if (mode === "cron-probe") {
    for (const key of CRON_TOKEN_KEYS) childEnv[key] = secret;
    childEnv.CRON_AUTH_SHAPE_PROBE_ONLY = probeMode;
  }

  // Provider and hosted-runtime keys are shadowed unconditionally.
  for (const key of DISABLED_PROVIDER_ENV_KEYS) {
    if (Object.hasOwn(childEnv, key)) {
      throw new Error(
        `${key} is both a local-safe value and a disabled provider key; refusing an ambiguous child environment.`,
      );
    }
    childEnv[key] = "";
  }

  // Then every key the repository's `.env*` files declare that is not one of the
  // validated or generated local-safe values above.
  const shadowedEnvFileKeys = [];
  for (const key of envFileKeys) {
    if (Object.hasOwn(childEnv, key)) continue;
    childEnv[key] = "";
    shadowedEnvFileKeys.push(key);
  }

  return { childEnv, shadowedEnvFileKeys };
}

/**
 * The standalone plugin app receives only its public Supabase connection and
 * the local runtime controls it needs. In particular, it never receives the
 * service-role key, database URL, profile-claim secret, or mail credentials
 * that the platform child needs.
 *
 * @param {{
 *   appEnv: Record<string, string>,
 *   isolated: { apiPort: number, databasePort: number, smtpPort: number },
 *   ledgerPath: string,
 *   envFileKeys?: string[],
 *   serverMode?: "development" | "production",
 *   hostEnv?: Record<string, string | undefined>,
 * }} options
 */
export function buildPluginApplicationChildEnvironment(options) {
  const {
    appEnv,
    isolated,
    ledgerPath,
    envFileKeys = [],
    serverMode = "development",
    hostEnv = process.env,
  } = options;
  if (serverMode !== "development" && serverMode !== "production") {
    throw new Error(`Unknown isolated plugin server mode: ${serverMode}`);
  }

  /** @type {Record<string, string>} */
  const childEnv = {};
  for (const key of OS_RUNTIME_KEYS) {
    const value = hostEnv[key];
    if (typeof value === "string" && value !== "") childEnv[key] = value;
  }

  const supabaseUrl = appEnv.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = appEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !publishableKey) {
    throw new Error(
      "Validated isolated plugin environment is missing its public Supabase configuration.",
    );
  }

  childEnv.NODE_ENV = serverMode;
  childEnv.NEXT_TELEMETRY_DISABLED = "1";
  childEnv.PORT = String(LOCAL_PLUGIN_APPLICATION_PORT);
  childEnv.SUPABASE_URL = supabaseUrl;
  childEnv.SUPABASE_PUBLISHABLE_KEY = publishableKey;
  childEnv.NEXT_PUBLIC_SUPABASE_URL = supabaseUrl;
  childEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = publishableKey;
  childEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY = appEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  childEnv.VC_MICROFRONTENDS_CONFIG = "./microfrontends.host.json";
  childEnv.CRON_EGRESS_LEDGER = ledgerPath;
  childEnv.CRON_EGRESS_ALLOWED_LOOPBACK_PORTS = [
    isolated.apiPort,
    isolated.databasePort,
    LOCAL_PLUGIN_APPLICATION_PORT,
    APP_PORT,
  ].join(",");
  childEnv.NODE_OPTIONS = `--require ${EGRESS_GUARD}`;

  for (const key of DISABLED_PROVIDER_ENV_KEYS) childEnv[key] = "";
  for (const key of envFileKeys) {
    if (Object.hasOwn(childEnv, key)) continue;
    childEnv[key] = "";
  }
  return childEnv;
}

// ---------------------------------------------------------------------------
// Next, started directly through Node
// ---------------------------------------------------------------------------

/**
 * A real `node`, never an ambient `bun run dev`. Going through a package script
 * adds a shell that re-reads a profile and a runtime that loads `.env*` files of
 * its own — two more ways for a value this runner deliberately shadowed to come
 * back.
 */
export function resolveNodeExecutable() {
  const base = path.basename(process.execPath);
  if (base === "node" || base === "node.exe") return process.execPath;

  const found = spawnSync(
    "node",
    ["-e", "process.stdout.write(process.execPath)"],
    {
      encoding: "utf8",
    },
  );
  if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  throw new Error(
    "The isolated DVHS CSF children require a real node executable on PATH.",
  );
}

/**
 * Install the independently locked child application when a fresh root
 * checkout has not installed it yet. The installer receives a disposable home
 * and cache, so ambient registry credentials and provider secrets do not cross
 * this setup boundary.
 *
 * @param {{ pluginRoot?: string, homeDirectory: string, bunExecutable?: string }} options
 */
export function ensurePluginApplicationDependencies({
  pluginRoot = PLUGIN_APPLICATION_ROOT,
  homeDirectory,
  bunExecutable = "bun",
}) {
  const nextBin = path.join(
    pluginRoot,
    "node_modules",
    "next",
    "dist",
    "bin",
    "next",
  );
  if (existsSync(nextBin)) return { installed: false, nextBin };

  for (const requiredFile of ["package.json", "bun.lock"]) {
    const requiredPath = path.join(pluginRoot, requiredFile);
    if (!existsSync(requiredPath)) {
      throw new Error(
        `Cannot install the plugin application without ${requiredPath}.`,
      );
    }
  }

  const cacheDirectory = path.join(homeDirectory, ".cache");
  mkdirSync(cacheDirectory, { recursive: true, mode: 0o700 });
  const installEnv = {};
  for (const key of OS_RUNTIME_KEYS) {
    if (key === "HOME") continue;
    const value = process.env[key];
    if (typeof value === "string" && value !== "") installEnv[key] = value;
  }
  installEnv.HOME = homeDirectory;
  installEnv.XDG_CACHE_HOME = cacheDirectory;
  installEnv.BUN_INSTALL_CACHE_DIR = path.join(cacheDirectory, "bun-install");
  installEnv.NEXT_TELEMETRY_DISABLED = "1";

  const result = spawnSync(
    bunExecutable,
    ["--no-env-file", "install", "--frozen-lockfile", "--ignore-scripts"],
    {
      cwd: pluginRoot,
      env: installEnv,
      stdio: "inherit",
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `The plugin application dependency install exited with code ${result.status}.`,
    );
  }
  if (!existsSync(nextBin)) {
    throw new Error(
      `The plugin application dependency install did not create ${nextBin}.`,
    );
  }
  return { installed: true, nextBin };
}

/**
 * @param {number} port
 * @param {string} [repoRoot]
 * @param {"webpack" | "turbopack"} [bundler]
 */
export function resolveNextDevCommand(
  port,
  repoRoot = REPO_ROOT,
  bundler = "webpack",
) {
  const nextBin = path.join(
    repoRoot,
    "node_modules",
    "next",
    "dist",
    "bin",
    "next",
  );
  if (!existsSync(nextBin)) {
    throw new Error(`Missing the local Next executable: ${nextBin}`);
  }
  if (bundler !== "webpack" && bundler !== "turbopack") {
    throw new Error(`Unknown isolated Next bundler: ${bundler}`);
  }
  return {
    command: resolveNodeExecutable(),
    // Next 16 defaults to Turbopack, whose compiler child opens an ephemeral
    // loopback IPC socket. The isolated runner intentionally permits only its
    // declared Supabase, database, Mailpit, and app ports, so that internal
    // socket correctly fails closed. Webpack is the supported Next CLI fallback
    // and keeps compilation in-process without widening the egress allowlist.
    // The cron-only harness opts into Turbopack separately: its guard permits
    // loopback compiler IPC, and Turbopack defers Next's remote version lookup
    // until a browser HMR connection exists. That harness never opens one.
    args: [
      nextBin,
      "dev",
      bundler === "webpack" ? "--webpack" : "--turbopack",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
  };
}

/**
 * Build and serve the browser suite through Next's production runtime. CI uses
 * this path so authenticated Server Actions are never coupled to a cold HMR
 * compiler generation. Both commands still run in the same provider-disabled
 * isolated environment as the development server.
 *
 * @param {number} port
 * @param {string} [repoRoot]
 */
export function resolveNextProductionCommands(port, repoRoot = REPO_ROOT) {
  const nextBin = path.join(
    repoRoot,
    "node_modules",
    "next",
    "dist",
    "bin",
    "next",
  );
  if (!existsSync(nextBin)) {
    throw new Error(`Missing the local Next executable: ${nextBin}`);
  }
  const command = resolveNodeExecutable();
  return {
    build: { command, args: [nextBin, "build", "--webpack"] },
    start: {
      command,
      args: [
        nextBin,
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ],
    },
  };
}

/** @param {"development" | "production"} serverMode */
export function resolvePluginApplicationCommands(
  serverMode,
  pluginRoot = PLUGIN_APPLICATION_ROOT,
) {
  const nextBin = path.join(
    pluginRoot,
    "node_modules",
    "next",
    "dist",
    "bin",
    "next",
  );
  if (!existsSync(nextBin)) {
    throw new Error(
      `Missing the plugin application's Next executable: ${nextBin}`,
    );
  }
  const command = resolveNodeExecutable();
  const startArgs = [
    nextBin,
    serverMode === "production" ? "start" : "dev",
    ...(serverMode === "development" ? ["--webpack"] : []),
    "--hostname",
    "127.0.0.1",
    "--port",
    String(LOCAL_PLUGIN_APPLICATION_PORT),
  ];
  return serverMode === "production"
    ? {
        build: { command, args: [nextBin, "build", "--webpack"] },
        start: { command, args: startArgs },
      }
    : { start: { command, args: startArgs } };
}

// ---------------------------------------------------------------------------
// Port ownership
// ---------------------------------------------------------------------------

/**
 * Refuse an occupied port rather than adopting whatever answers on it. An
 * adopted server is a server whose environment, workers, and credentials are
 * unknown — exactly what this runner exists to bound.
 *
 * @param {number} port
 */
export function assertPortFree(port) {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", (error) => {
      reject(
        new Error(
          error.code === "EADDRINUSE"
            ? `Refusing to adopt a server already listening on 127.0.0.1:${port}.`
            : `Could not claim 127.0.0.1:${port}: ${error.message}`,
        ),
      );
    });
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolve());
    });
  });
}

/**
 * The same global-per-user allocator root the isolated launcher uses. It is
 * deliberately not TMPDIR-derived: two shells with different TMPDIR values still
 * contend for the same host port.
 */
export function appPortClaimRoot(env = process.env) {
  const override = env.CSF_ISOLATED_CLAIM_ROOT;
  if (override) {
    if (env.CSF_ISOLATED_TEST_CLAIM_ROOT !== "hermetic-test") {
      throw new Error(
        "CSF_ISOLATED_CLAIM_ROOT is a test-only override; it requires CSF_ISOLATED_TEST_CLAIM_ROOT=hermetic-test.",
      );
    }
    return override;
  }
  const uid =
    typeof process.getuid === "function" ? process.getuid() : "shared";
  return `/tmp/lets-assist-csf-isolated-claims-${uid}`;
}

function assertPrivateDirectory(target) {
  const stats = lstatSync(target);
  if (stats.isSymbolicLink())
    throw new Error(`Refusing a symlinked claim path: ${target}`);
  if (!stats.isDirectory())
    throw new Error(`Refusing a non-directory claim path: ${target}`);
  if (typeof process.getuid === "function" && stats.uid !== process.getuid()) {
    throw new Error(
      `Refusing a claim directory owned by another user: ${target}`,
    );
  }
  if ((stats.mode & 0o077) !== 0) {
    throw new Error(
      `Refusing a group/world-accessible claim directory: ${target}`,
    );
  }
}

/**
 * One atomic `mkdir` — never `mkdir -p` — plus a run-scoped ownership token, so
 * release can prove the claim being removed is the claim this process took.
 *
 * @param {Record<string, string | undefined>} [env]
 */
export function claimAppPort(env = process.env) {
  const claimRoot = appPortClaimRoot(env);
  mkdirSync(claimRoot, { recursive: true, mode: 0o700 });
  assertPrivateDirectory(claimRoot);

  const claimPath = path.join(claimRoot, APP_PORT_CLAIM_NAME);
  try {
    mkdirSync(claimPath, { mode: 0o700 });
  } catch (error) {
    if (error.code === "EEXIST") {
      throw new Error(
        `Another isolated app runner already owns port ${APP_PORT}. Claim directory: ${claimPath}`,
      );
    }
    throw error;
  }
  assertPrivateDirectory(claimPath);

  const token = randomBytes(16).toString("hex");
  const ownerPath = path.join(claimPath, "owner");
  writeFileSync(ownerPath, `pid=${process.pid}\ntoken=${token}\n`, {
    mode: 0o600,
  });

  return { claimPath, ownerPath, token };
}

/**
 * Remove only this process's own claim. A claim whose owner file is missing,
 * unreadable, or carries someone else's token is left exactly where it is:
 * a stale claim is recoverable, a stolen one is not.
 *
 * Nothing here adopts or reclaims a claim it did not take. The way a claim
 * stops being left behind is that the owning process always reaches this
 * function, which is what the supervisor below exists to guarantee.
 *
 * @param {{ claimPath: string, ownerPath: string, token: string }} claim
 */
export function releaseAppPort(claim) {
  let recorded = "";
  try {
    recorded = readFileSync(claim.ownerPath, "utf8");
  } catch {
    console.error(
      `Refusing to remove ${claim.claimPath}: its ownership record could not be read.`,
    );
    return false;
  }
  if (!recorded.includes(`token=${claim.token}\n`)) {
    console.error(
      `Refusing to remove ${claim.claimPath}: it no longer carries this runner's ownership token.`,
    );
    return false;
  }
  rmSync(claim.ownerPath, { force: true });
  // rmdir, never a recursive remove: if anything unexpected is inside the claim
  // this fails loudly instead of deleting it.
  rmdirSync(claim.claimPath);
  return true;
}

// ---------------------------------------------------------------------------
// Owned children
// ---------------------------------------------------------------------------

/**
 * Signalling a process group is not an assertion that the group still exists.
 *
 * Once a detached child exits, `kill(-pgid)` reports ESRCH after the child has
 * been reaped and, on Darwin, EPERM in the window before it is — the group
 * still holds a member the kernel will not let anyone signal. Both answers mean
 * the same thing here: there is nothing left to stop.
 */
const ABSENT_PROCESS_GROUP_CODES = new Set(["ESRCH", "EPERM"]);

/**
 * How long a child group gets to leave on its own before it is killed. A Next
 * development child stuck in compiler teardown must not keep Playwright's owned
 * web-server plugin alive indefinitely.
 */
export const FORCED_SHUTDOWN_DELAY_MS = 5_000;

/**
 * Send one signal to one owned child's process group without ever throwing.
 *
 * This runs as a signal disposition. A throw from here is an uncaught exception
 * that ends the runner on the spot — with the port claim still taken — which is
 * exactly how a graceful Playwright teardown used to strand `app-port-3000`:
 * the first signal made the children exit, and forwarding the second one hit
 * their not-yet-reaped groups and raised EPERM.
 *
 * @param {number | undefined} pid
 * @param {NodeJS.Signals} signal
 * @param {(message: string) => void} [report]
 * @returns {boolean} whether a live group was signalled
 */
export function forwardSignalToProcessGroup(
  pid,
  signal,
  report = console.error,
) {
  if (!pid) return false;
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if (!ABSENT_PROCESS_GROUP_CODES.has(error?.code)) {
      report(
        `Could not send ${signal} to isolated child group ${pid}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return false;
  }
}

/**
 * The claim's lifetime, expressed once.
 *
 * The signal disposition is installed here, by construction, because the claim
 * is taken before the first child exists: the isolated browser profile spends
 * minutes in a production build between the two, and a teardown landing in that
 * window used to kill the runner under Node's default disposition and leave the
 * claim behind. `stop()` is the single release path, so every exit — a signal,
 * a failed build, a child that never spawned, a normal shutdown — gives the
 * port back through the same token check.
 *
 * @param {{
 *   release: () => boolean,
 *   forcedShutdownDelayMs?: number,
 *   signals?: NodeJS.Signals[],
 *   spawnChild?: typeof spawn,
 *   report?: (message: string) => void,
 * }} options
 */
export function createOwnedChildSupervisor({
  release,
  forcedShutdownDelayMs = FORCED_SHUTDOWN_DELAY_MS,
  signals = ["SIGINT", "SIGTERM", "SIGHUP"],
  spawnChild = spawn,
  report = console.error,
}) {
  /** @type {import("node:child_process").ChildProcess[]} */
  const children = [];
  /** @type {Promise<{ name: string, code: number | null, signal: NodeJS.Signals | null }>[]} */
  const exits = [];
  /** @type {NodeJS.Signals | null} */
  let requestedSignal = null;
  /** @type {NodeJS.Timeout | null} */
  let forcedShutdown = null;
  let stopped = false;

  const forward = (signal) => {
    for (const child of children) {
      forwardSignalToProcessGroup(child.pid, signal, report);
    }
  };

  const escalate = () => {
    if (forcedShutdown) return;
    forcedShutdown = setTimeout(
      () => forward("SIGKILL"),
      forcedShutdownDelayMs,
    );
    forcedShutdown.unref();
  };

  const signalHandlers = new Map();
  for (const signal of signals) {
    const handler = () => {
      requestedSignal ??= signal;
      try {
        forward(signal);
        escalate();
      } catch (error) {
        // Belt and braces around the disposition itself: the runner must live
        // long enough to release, whatever happened above.
        report(
          `Isolated teardown for ${signal} did not complete: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    };
    signalHandlers.set(signal, handler);
    process.on(signal, handler);
  }

  return {
    get requestedSignal() {
      return requestedSignal;
    },

    /**
     * A point a pending shutdown must not be carried past. Handling the signal
     * is what stops Node from ending the process, so without this the runner
     * would answer a teardown by starting a multi-minute production build.
     *
     * Yield so a queued signal handler runs before starting the next phase.
     * Builds are owned asynchronous children too, so a teardown cannot miss
     * their process group and then wait behind a blocking build.
     */
    async checkpoint() {
      await new Promise((resolve) => setImmediate(resolve));
      if (requestedSignal) {
        throw new Error(
          `The isolated app runner received ${requestedSignal} before its children were running.`,
        );
      }
    },

    /**
     * @param {string} name
     * @param {string} command
     * @param {string[]} args
     * @param {{ cwd: string, env: Record<string, string> }} options
     */
    spawnOwnedChild(name, command, args, { cwd, env }) {
      const child = spawnChild(command, args, {
        cwd,
        env,
        stdio: ["ignore", "inherit", "inherit"],
        detached: true,
      });
      children.push(child);
      const exit = new Promise((resolve) => {
        child.once("exit", (code, signal) => resolve({ name, code, signal }));
        // A child that never starts emits `error` and no `exit`. Left alone it
        // would make the drain below wait forever on an exit that cannot come,
        // and the claim would only come back when someone killed the runner.
        child.once("error", (error) => {
          report(
            `The isolated ${name} child could not start: ${error.message}`,
          );
          resolve({ name, code: 1, signal: null });
        });
      });
      exits.push(exit);
      // A signal that arrived while this child was being spawned still applies
      // to it.
      if (requestedSignal) {
        forward(requestedSignal);
        escalate();
      }
      return exit;
    },

    /**
     * Run a build under the same claim and signal ownership as the servers.
     * Its settled exit must not participate in the later runtime drain.
     * @param {string} name
     * @param {string} command
     * @param {string[]} args
     * @param {{ cwd: string, env: Record<string, string> }} options
     */
    async runOwnedBuild(name, command, args, options) {
      const childIndex = children.length;
      const exit = this.spawnOwnedChild(name, command, args, options);
      const child = children[childIndex];
      try {
        const result = await exit;
        await this.checkpoint();
        return result;
      } finally {
        const completedChild = children.indexOf(child);
        if (completedChild >= 0) children.splice(completedChild, 1);
        const completedExit = exits.indexOf(exit);
        if (completedExit >= 0) exits.splice(completedExit, 1);
      }
    },

    /**
     * Wait for the whole owned group to be gone before the claim goes back:
     * releasing first would let a peer take a port this runner is still
     * vacating.
     */
    async drain() {
      if (exits.length === 0) return null;
      const firstExit = await Promise.race(exits);
      forward("SIGTERM");
      escalate();
      await Promise.all(exits);
      return firstExit;
    },

    /**
     * Restore the default signal disposition and give the claim back, exactly
     * once. Safe on every path, including the ones that threw before a child
     * existed.
     */
    stop() {
      if (stopped) return false;
      stopped = true;
      if (forcedShutdown) clearTimeout(forcedShutdown);
      for (const [signal, handler] of signalHandlers) {
        process.removeListener(signal, handler);
      }
      return release();
    },
  };
}

// ---------------------------------------------------------------------------
// Entrypoint
// ---------------------------------------------------------------------------

// Compare resolved paths: an invocation through a symlinked prefix (macOS
// /tmp -> /private/tmp, a symlinked checkout) is still this file being run
// directly, and importing it from a test must never start Next.
function isEntrypoint() {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  try {
    return realpathSync(process.argv[1]) === realpathSync(self);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(self);
  }
}

async function main() {
  const isolated = inspectCsfIsolatedWorkDir(process.env.CSF_ISOLATED_WORK_DIR);
  const appEnv = loadCsfIsolatedAppEnvironment(
    process.env.CSF_ISOLATED_WORK_DIR,
  );

  const serverMode = process.env.CSF_BROWSER_SERVER_MODE ?? "development";
  if (serverMode !== "development" && serverMode !== "production") {
    throw new Error(`Unknown isolated browser server mode: ${serverMode}`);
  }
  const includeClub = !process.argv.includes("--platform-only");
  const next =
    serverMode === "production"
      ? resolveNextProductionCommands(APP_PORT, REPO_ROOT)
      : { start: resolveNextDevCommand(APP_PORT, REPO_ROOT) };
  const envFileKeys = discoverRepositoryEnvFileKeys(REPO_ROOT, serverMode);
  const ledgerPath = path.join(
    isolated.workDir,
    "isolated-app-egress-ledger.jsonl",
  );
  writeFileSync(ledgerPath, "", { mode: 0o600 });

  const { childEnv, shadowedEnvFileKeys } = buildIsolatedChildEnvironment({
    mode: "isolated-app",
    appEnv,
    isolated,
    port: APP_PORT,
    ledgerPath,
    envFileKeys,
    serverMode,
  });
  // Free before the claim, so an occupied port never even takes one.
  await Promise.all([
    assertPortFree(APP_PORT),
    includeClub && assertPortFree(LOCAL_PLUGIN_APPLICATION_PORT),
  ]);
  const claim = claimAppPort();
  // Installed with the claim, not with the children: everything below this line
  // runs under a disposition that ends in `stop()`.
  const supervisor = createOwnedChildSupervisor({
    release: () => releaseAppPort(claim),
  });

  try {
    // And free again after the claim: a server that appeared in between must
    // start nothing, and must give back only the claim this process took.
    await Promise.all([
      assertPortFree(APP_PORT),
      includeClub && assertPortFree(LOCAL_PLUGIN_APPLICATION_PORT),
    ]);

    console.log("DVHS CSF isolated app runner");
    console.log(`  isolated project : ${isolated.projectId}`);
    console.log(`  supabase api     : 127.0.0.1:${isolated.apiPort}`);
    console.log(
      `  mailpit smtp     : 127.0.0.1:${isolated.smtpPort} (local mail only)`,
    );
    console.log(
      `  app              : http://127.0.0.1:${APP_PORT} (owned claim ${claim.claimPath})`,
    );
    console.log(`  child env keys   : ${Object.keys(childEnv).length}`);
    console.log(`  .env* keys shadowed: ${shadowedEnvFileKeys.length}`);
    console.log(`  egress ledger    : ${ledgerPath}`);

    if ("build" in next) {
      await supervisor.checkpoint();
      console.log("  browser runtime  : production build");
      const build = await supervisor.runOwnedBuild(
        "platform build",
        next.build.command,
        next.build.args,
        {
          cwd: REPO_ROOT,
          env: childEnv,
        },
      );
      if (build.code !== 0) {
        throw new Error(
          `The isolated Next production build exited with code ${build.code}.`,
        );
      }
    } else {
      console.log("  browser runtime  : development server");
    }

    if (includeClub) {
      await supervisor.checkpoint();
      ensurePluginApplicationDependencies({
        homeDirectory: path.join(isolated.workDir, "plugin-dependency-install"),
      });
      const pluginNext = resolvePluginApplicationCommands(serverMode);
      const pluginChildEnv = buildPluginApplicationChildEnvironment({
        appEnv,
        isolated,
        ledgerPath,
        serverMode,
        envFileKeys: discoverRepositoryEnvFileKeys(
          PLUGIN_APPLICATION_ROOT,
          serverMode,
        ),
      });
      console.log(
        `  plugin app       : http://127.0.0.1:${LOCAL_PLUGIN_APPLICATION_PORT}`,
      );
      if ("build" in pluginNext) {
        await supervisor.checkpoint();
        const build = await supervisor.runOwnedBuild(
          "plugin application build",
          pluginNext.build.command,
          pluginNext.build.args,
          {
            cwd: PLUGIN_APPLICATION_ROOT,
            env: pluginChildEnv,
          },
        );
        if (build.code !== 0) {
          throw new Error(
            `The isolated plugin application build exited with code ${build.code}.`,
          );
        }
      }

      await supervisor.checkpoint();
      supervisor.spawnOwnedChild(
        "plugin application",
        pluginNext.start.command,
        pluginNext.start.args,
        { cwd: PLUGIN_APPLICATION_ROOT, env: pluginChildEnv },
      );
    }

    await supervisor.checkpoint();
    supervisor.spawnOwnedChild(
      "platform application",
      next.start.command,
      next.start.args,
      { cwd: REPO_ROOT, env: childEnv },
    );

    const firstExit = await supervisor.drain();
    process.exitCode = firstExit.signal ? 1 : (firstExit.code ?? 1);
  } finally {
    supervisor.stop();
  }
}

if (isEntrypoint()) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
