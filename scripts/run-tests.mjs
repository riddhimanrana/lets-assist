#!/usr/bin/env node

import { runIsolated, testWorkers } from "./ci/isolated-tests.mjs";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import fg from "fast-glob";
import { needsIsolatedProcess } from "./ci/test-isolation.mjs";
import { selectShard, shardFromArguments } from "./ci/test-shards.mjs";

const supportedArguments = new Set([
  "--root-only",
  "--platform-only",
  "--plugins-only",
  "--private-only",
  "--application-only",
  "--list",
]);
const unknownArguments = process.argv
  .slice(2)
  .filter(
    (argument) =>
      !supportedArguments.has(argument) && !argument.startsWith("--shard="),
  );
if (unknownArguments.length > 0) {
  throw new Error(
    `Unknown test-runner argument: ${unknownArguments.join(", ")}`,
  );
}

const applicationOnly = process.argv.includes("--application-only");
const platformOnly = process.argv.includes("--platform-only");
const rootOnly = process.argv.includes("--root-only");
const pluginsOnly = process.argv.includes("--plugins-only");
const privateOnly = process.argv.includes("--private-only");
// --shard=<index>/<total> runs one deterministic share of the same inventory,
// in the same process groups. --list prints that share instead of running it.
const shard = shardFromArguments(process.argv.slice(2));
const listOnly = process.argv.includes("--list");
if (
  [rootOnly, pluginsOnly, privateOnly, applicationOnly].filter(Boolean).length >
    1 ||
  (platformOnly && (rootOnly || pluginsOnly || privateOnly))
) {
  throw new Error("Test scope arguments cannot be combined.");
}

const preload = [
  "--preload",
  "./scripts/local-dev/server-only-test-preload.ts",
];
const groups = [
  {
    name: "authentication and deployment safety",
    args: [
      "test",
      "app/api/google/oauth/callback/connection-selection.test.ts",
      "lib/auth/google-oauth-connection-store.test.ts",
      "lib/auth/google-oauth-state.test.ts",
      "lib/auth/google-oauth-connection-messages.test.ts",
      "lib/auth/google-oauth-authorization.test.ts",
      "scripts/check-source-data-hygiene.test.ts",
      "scripts/check-source-organization.test.ts",
      "scripts/check-supabase-seed-safety.test.ts",
      "scripts/private-submodule-ci-credential.test.ts",
      "scripts/local-dev/dv-local-env-app.test.ts",
      "scripts/local-dev/dv-local-env.test.ts",
      "scripts/local-dev/supabase-cli-version.test.ts",
      "scripts/verify-supabase-migration-parity.test.ts",
      "scripts/verify-deployment-environment.test.ts",
      "scripts/verify-production-schema-deployment.test.ts",
    ],
  },
  {
    name: "root acquisition and harness safety",
    args: [
      "test",
      ...preload,
      "components/projects/project-feed-lifecycle.test.ts",
      "lib/auth/theme-script-boundary.test.ts",
      "lib/ai/dependency-boundaries.test.ts",
      "lib/supabase/retry-query.test.ts",
      "lib/supabase/retry-policy-boundary.test.ts",
      "scripts/local-dev/csf-browser-harness.launcher-ownership.test.ts",
      "scripts/local-dev/csf-browser-harness.docker-lifecycle.test.ts",
      "scripts/local-dev/csf-browser-harness.verifier-workflow.test.ts",
      "scripts/local-dev/csf-browser-harness.ci-contracts.test.ts",
      "services/google-drive-metadata.test.ts",
      "services/google-sheets-report-safety.test.ts",
      "services/google-sheets-source-snapshot.test.ts",
    ],
  },
  {
    name: "seed execution plans",
    args: ["test", "scripts/local-dev/seed-platform.test.ts"],
  },
  {
    name: "cron auth and shape",
    args: [
      "test",
      ...preload,
      "scripts/local-dev/cron-auth-shape-probe.test.ts",
    ],
  },
  {
    name: "cron harness",
    args: ["test", "scripts/local-dev/test-cron-endpoints.test.ts"],
  },
  {
    name: "isolated app runner",
    args: ["test", "scripts/local-dev/run-dvhs-csf-isolated-app.test.ts"],
  },
];

const testFilePatterns = [
  "**/*.test.{ts,tsx,js,mjs,cjs}",
  "**/*.spec.{ts,tsx,js,mjs,cjs}",
];
const sharedDiscoveryIgnore = [
  "**/.artifacts/**",
  "**/.next/**",
  "**/node_modules/**",
  "lib/plugins/private/apps/**",
  "lib/plugins/private/plugins/dv-speech-debate/**",
  "tests/e2e/**",
];
const discoveryIgnore = [...sharedDiscoveryIgnore];
if (platformOnly) discoveryIgnore.push("lib/plugins/private/**");
if (rootOnly) discoveryIgnore.push("lib/plugins/**");
if (applicationOnly) discoveryIgnore.push("scripts/**");

function isTestFileArgument(argument) {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(argument);
}

function filesNamedByGroup(group) {
  return group.args.filter(
    (argument) =>
      isTestFileArgument(argument) &&
      (!applicationOnly || !argument.startsWith("scripts/")),
  );
}

// Module mocks and minimal-DOM installs both change process-wide globals.
function hasGlobalModuleMock(file) {
  return needsIsolatedProcess(readFileSync(file, "utf8"));
}

const explicitlyGroupedFiles = new Set(groups.flatMap(filesNamedByGroup));
// Discover once. Read source for mock isolation only after shard selection.
// Listing a shard never needs to read the contents of every other test.
const prefix = privateOnly
  ? "lib/plugins/private/"
  : pluginsOnly
    ? "lib/plugins/"
    : "";
const discoveredFiles = await fg(
  testFilePatterns.map((pattern) => prefix + pattern),
  {
    cwd: process.cwd(),
    ignore: discoveryIgnore,
    onlyFiles: true,
    unique: true,
  },
);
const discoveredRootFiles = [];
const discoveredPluginFiles = [];
for (const file of discoveredFiles) {
  if (file.startsWith("lib/plugins/")) discoveredPluginFiles.push(file);
  else discoveredRootFiles.push(file);
}
discoveredPluginFiles.sort();
const remainingRootFiles = discoveredRootFiles
  .filter((file) => !explicitlyGroupedFiles.has(file))
  .sort();

function partitionTests(files) {
  const ordinary = [];
  const isolated = [];
  for (const file of files) {
    if (!inShard(file)) continue;
    if (hasGlobalModuleMock(file)) isolated.push(file);
    else ordinary.push(file);
  }
  return { ordinary, isolated };
}

// Bun can load .env.local before the package script even starts. Forward
// only the tools and OS settings needed by tests, including their subprocesses.
// Application configuration belongs to fixtures, including on a CI runner.
const unitEnvironment = Object.fromEntries(
  [
    "PATH",
    "HOME",
    "USER",
    "TMPDIR",
    "TMP",
    "TEMP",
    "LANG",
    "LC_ALL",
    "TZ",
    "SYSTEMROOT",
    "USERPROFILE",
    "COMSPEC",
    "PATHEXT",
    "CI",
    "GITHUB_ACTIONS",
    "NO_COLOR",
    "FORCE_COLOR",
    "TERM",
    "BUN_INSTALL",
    "BUN_INSTALL_CACHE_DIR",
  ].flatMap((key) =>
    process.env[key] === undefined ? [] : [[key, process.env[key]]],
  ),
);

function runBunTests(name, args) {
  console.log(`\n[test] ${name}`);
  // Bun treats paths without ./ as substring filters across the repository.
  const exactArgs = args.map((arg) =>
    isTestFileArgument(arg) ? `./${arg}` : arg,
  );
  const result = spawnSync("bun", ["--no-env-file", ...exactArgs], {
    cwd: process.cwd(),
    env: unitEnvironment,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function runGroup(group) {
  const { ordinary: ordinaryFiles, isolated: isolatedFiles } = partitionTests(
    filesNamedByGroup(group),
  );
  const commonArgs = group.args.filter(
    (argument) => !isTestFileArgument(argument),
  );

  if (ordinaryFiles.length > 0) {
    runBunTests(group.name, [...commonArgs, ...ordinaryFiles]);
  }
  for (const file of isolatedFiles) {
    runBunTests(`${group.name} mock-isolated root test: ${file}`, [
      ...commonArgs,
      file,
    ]);
  }
}

if (!pluginsOnly && !privateOnly && discoveredRootFiles.length === 0) {
  throw new Error("No root test files were discovered.");
}
if (!rootOnly && discoveredPluginFiles.length === 0) {
  throw new Error("No plugin test files were discovered.");
}

// The inventory is every file this invocation would run. A shard takes its
// share of that one sorted list, so the shards of a run are disjoint and
// together cover it. Each file keeps the process it would have had unsharded:
// a named group, the shared ordinary batch, or its own mock-isolated process.
const runsRoot = !pluginsOnly && !privateOnly;
const runsPlugins = !rootOnly;
const inventory = [
  ...(runsRoot
    ? [...groups.flatMap(filesNamedByGroup), ...remainingRootFiles]
    : []),
  ...(runsPlugins ? discoveredPluginFiles : []),
];
const selectedFiles = selectShard(inventory, shard);
const selected = new Set(selectedFiles);
const shardLabel = shard ? ` shard ${shard.index}/${shard.total}` : "";

function inShard(file) {
  return selected.has(file);
}

if (listOnly) {
  // A pipe may still be draining when a large inventory has been queued.
  // Wait for the write callback before exiting so consumers see every file.
  await new Promise((resolve, reject) => {
    process.stdout.write(
      selectedFiles.length ? `${selectedFiles.join("\n")}\n` : "",
      (error) => {
        if (error) reject(error);
        else resolve();
      },
    );
  });
  process.exit(0);
}

if (shard) {
  console.log(
    `[test]${shardLabel}: ${selectedFiles.length} of ${new Set(inventory).size} test files.`,
  );
  if (selectedFiles.length === 0) {
    // Fewer files than shards. The inventory itself is non-empty (checked
    // above), so the other shards run it and this one has nothing to do.
    console.log(`[test]${shardLabel}: no test files in this share; passing.`);
    process.exit(0);
  }
}

const workers = testWorkers();
console.log(`[test] Running up to ${workers} isolated processes at a time.`);
const runMocks = (files, scope) =>
  runIsolated(files, {
    args: ["test", ...preload],
    env: unitEnvironment,
    workers,
    scope,
  });

if (runsRoot) {
  for (const group of groups) runGroup(group);

  const { ordinary: shardOrdinaryRootFiles, isolated: isolatedMockFiles } =
    partitionTests(remainingRootFiles);
  if (shardOrdinaryRootFiles.length > 0) {
    runBunTests("remaining root unit tests", [
      "test",
      ...preload,
      ...shardOrdinaryRootFiles,
    ]);
  }

  await runMocks(
    isolatedMockFiles.filter((file) => !file.startsWith("scripts/")),
    "root",
  );
  for (const file of isolatedMockFiles.filter((file) =>
    file.startsWith("scripts/"),
  )) {
    runBunTests(`mock-isolated root test: ${file}`, ["test", ...preload, file]);
  }
}

if (runsPlugins) {
  const {
    ordinary: shardOrdinaryPluginFiles,
    isolated: isolatedPluginMockFiles,
  } = partitionTests(discoveredPluginFiles);
  if (shardOrdinaryPluginFiles.length > 0) {
    runBunTests("ordinary plugin unit and security", [
      "test",
      ...preload,
      ...shardOrdinaryPluginFiles,
    ]);
  }

  await runMocks(isolatedPluginMockFiles, "plugin");
}

console.log(
  `\n[test] PASS${shard ? ` (${shardLabel.trim()}, ${selectedFiles.length} files run here)` : ""}: ${pluginsOnly || privateOnly ? 0 : discoveredRootFiles.length} root and ${rootOnly ? 0 : discoveredPluginFiles.length} plugin test files were discovered; every mock-sensitive file ran in its own Bun process.`,
);
