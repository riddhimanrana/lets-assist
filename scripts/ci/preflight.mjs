#!/usr/bin/env bun
// Runs the pull request gate on a developer machine.
//
// The step list comes from .github/workflows/ci.yml itself (see
// workflow-plan.mjs). Steps that only make sense on a runner are named and
// skipped. Commands shared by several jobs run once, first. After that each job
// is a lane: lanes run side by side as they do in CI, and the steps inside a
// lane run in workflow order. Shards of one job share this working tree, so
// they run one after another rather than at the same time.

import { execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pullRequestPlan, scheduleSteps } from "./workflow-plan.mjs";

const repositoryRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const workflowPath = join(repositoryRoot, ".github/workflows/ci.yml");
const logDirectory = join(repositoryRoot, ".artifacts/ci-preflight");
const FAILURE_TAIL_LINES = 40;
const FAILURE_TAIL_BYTES = 64 * 1024;

export function preflightArguments(args) {
  const options = { base: null, serial: false, list: false };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--serial") options.serial = true;
    else if (argument === "--list") options.list = true;
    else if (argument === "--base") {
      options.base = args[index + 1] ?? "";
      index += 1;
    } else if (argument.startsWith("--base=")) {
      options.base = argument.slice("--base=".length);
    } else {
      throw new Error(
        `Unknown argument: ${argument}\nUsage: bun run ci:preflight [--base <sha>] [--serial] [--list]`,
      );
    }
  }
  return options;
}

function git(args) {
  return execFileSync("git", args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

// The affected-test step needs an exact commit. A ref or short SHA given on
// the command line is resolved here; nothing is fetched.
export function resolveBase(requested, run = git) {
  let sha;
  if (requested === null) {
    try {
      sha = run(["merge-base", "HEAD", "origin/development"]);
    } catch {
      throw new Error(
        "No merge base with origin/development. Fetch it, or pass --base <sha>.",
      );
    }
  } else {
    if (!/^[\w./-]+$/u.test(requested) || requested.startsWith("-"))
      throw new Error(`Invalid --base value: ${requested}`);
    try {
      sha = run(["rev-parse", "--verify", `${requested}^{commit}`]);
    } catch {
      throw new Error(`--base does not name a commit here: ${requested}`);
    }
  }
  if (!/^[0-9a-f]{40}$/u.test(sha))
    throw new Error(`Could not resolve the base commit: ${sha}`);
  return sha;
}

function seconds(milliseconds) {
  return `${(milliseconds / 1000).toFixed(1)}s`.padStart(7);
}

function logName(step, index) {
  const slug = `${step.job}-${step.name}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "");
  return `${String(index).padStart(2, "0")}-${slug}.log`;
}

export function readFailureTail(logPath) {
  const fd = openSync(logPath, "r");
  try {
    const { size } = fstatSync(fd);
    const length = Math.min(size, FAILURE_TAIL_BYTES);
    if (!length) return [];
    const buffer = Buffer.alloc(length);
    const bytes = readSync(fd, buffer, 0, length, size - length);
    return buffer
      .toString("utf8", 0, bytes)
      .trimEnd()
      .split("\n")
      .slice(-FAILURE_TAIL_LINES);
  } finally {
    closeSync(fd);
  }
}

export function runStep(step, index, directory = logDirectory) {
  return new Promise((resolveStep) => {
    const started = Date.now();
    const logPath = join(directory, logName(step, index));
    const fd = openSync(logPath, "w", 0o600);
    let child;
    // The same shell contract as a workflow `run:` step.
    try {
      child = spawn("bash", ["-e", "-c", step.run], {
        cwd: repositoryRoot,
        env: { ...process.env, ...step.env, LETS_ASSIST_LOCAL_PREFLIGHT: "1" },
        stdio: ["ignore", fd, fd],
      });
    } finally {
      closeSync(fd);
    }
    let failure;
    child.once("error", (error) => {
      failure = error;
    });
    child.once("close", (code, signal) => {
      const status = failure ? 1 : (code ?? 1);
      if (failure) appendFileSync(logPath, `\n${failure.message}\n`);
      if (signal) appendFileSync(logPath, `\nTerminated by ${signal}.\n`);
      resolveStep({
        step,
        passed: status === 0,
        status,
        duration: Date.now() - started,
        logPath,
      });
    });
  });
}

function report(result) {
  const { step, passed, duration, logPath } = result;
  console.log(
    `${passed ? "PASS" : "FAIL"} ${seconds(duration)}  ${step.job} > ${step.name}`,
  );
  if (passed) return;
  const lines = readFailureTail(logPath);
  console.log(
    `     last ${Math.min(lines.length, FAILURE_TAIL_LINES)} lines (full log: ${logPath}):`,
  );
  for (const line of lines) console.log(`     | ${line}`);
}

async function runLane(steps, results, nextIndex) {
  for (const step of steps) {
    const result = await runStep(step, nextIndex());
    results.push(result);
    report(result);
  }
}

async function main() {
  const options = preflightArguments(process.argv.slice(2));
  if (options.serial) process.env.LETS_ASSIST_TEST_WORKERS = "1";
  const baseSha = resolveBase(options.base);
  const plan = pullRequestPlan(readFileSync(workflowPath, "utf8"), { baseSha });
  const { setup, lanes } = scheduleSteps(plan.steps);

  console.log(
    `[preflight] base ${baseSha}${options.base === null ? " (merge base with origin/development)" : ""}`,
  );
  console.log(
    `[preflight] pull request jobs: ${[...new Set(plan.jobs.map((job) => job.label))].join(", ")}`,
  );
  const skipped = new Map();
  for (const { name, reason } of plan.skipped) {
    const key = `${name}: ${reason}`;
    skipped.set(key, (skipped.get(key) ?? 0) + 1);
  }
  console.log("[preflight] skipped here because they need a runner:");
  for (const [key, count] of skipped)
    console.log(`  - ${key}${count > 1 ? ` (in ${count} jobs)` : ""}`);

  const dirty = git(["status", "--porcelain"]).split("\n").filter(Boolean);
  if (dirty.length > 0) {
    console.log(
      `[preflight] Affected tests include committed and staged changes, edits and new non-ignored files (${dirty.length} status entries).`,
    );
  }

  if (options.list) {
    console.log("[preflight] setup, run once:");
    for (const step of setup) console.log(`  - ${step.name}: ${step.run}`);
    for (const lane of lanes) {
      console.log(
        `[preflight] lane ${[...new Set(lane.map((step) => step.job))].join(", ")}:`,
      );
      for (const step of lane)
        console.log(
          `  - ${step.name}: ${step.run.trim().split("\n").join(" && ")}`,
        );
    }
    return 0;
  }

  mkdirSync(logDirectory, { recursive: true });
  const started = Date.now();
  const results = [];
  let index = 0;
  const nextIndex = () => (index += 1);

  await runLane(setup, results, nextIndex);
  if (results.some((result) => !result.passed)) {
    const remaining = lanes.flat().length;
    console.log(
      `[preflight] setup failed; ${remaining} later steps were not run.`,
    );
    return 1;
  }

  if (options.serial) {
    for (const lane of lanes) await runLane(lane, results, nextIndex);
  } else {
    await Promise.all(lanes.map((lane) => runLane(lane, results, nextIndex)));
  }

  const failed = results.filter((result) => !result.passed);
  console.log(
    `[preflight] ${results.length - failed.length} passed, ${failed.length} failed in ${seconds(Date.now() - started).trim()}.`,
  );
  for (const { step } of failed)
    console.log(`[preflight] failed: ${step.job} > ${step.name}`);
  return failed.length === 0 ? 0 : 1;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    process.exit(await main());
  } catch (error) {
    console.error(`[preflight] ${error.message}`);
    process.exit(1);
  }
}
