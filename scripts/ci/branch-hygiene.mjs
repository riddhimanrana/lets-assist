#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const permanent = new Set(["development", "main"]);
const base = "refs/remotes/origin/development";
const root = fileURLToPath(new URL("../../", import.meta.url));

function repository(directory) {
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: directory,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    }).trimEnd();
  // Git walks up from an uninitialized submodule into its parent repository.
  if (
    realpathSync(git("rev-parse", "--show-toplevel")) !==
    realpathSync(directory)
  )
    throw new Error(
      "Initialize the requested repository before inspecting its branches.",
    );
  return git;
}

function branches(git, scope) {
  const lines = git(
    "for-each-ref",
    "--format=%(refname)%00%(objectname)%00%(worktreepath)%00%(symref)",
    scope,
  );
  const refs = new Map();
  if (!lines) return refs;
  for (const line of lines.split("\n")) {
    const fields = line.split("\0");
    const [ref, sha, path, symbolic] = fields;
    if (
      fields.length !== 4 ||
      !ref.startsWith(scope + "/") ||
      !/^[a-f0-9]{40,64}$/u.test(sha)
    )
      throw new Error("Unexpected branch listing. No branches were pruned.");
    if (!symbolic) refs.set(ref.slice(scope.length + 1), { sha, path });
  }
  return refs;
}

function inspect(git) {
  const development = git("rev-parse", "--verify", base + "^{commit}");
  const local = branches(git, "refs/heads");
  const remote = branches(git, "refs/remotes/origin");
  const merged = new Set(
    git(
      "for-each-ref",
      "--merged=" + development,
      "--format=%(refname:strip=2)",
      "refs/heads",
    ).split("\n"),
  );
  const rows = [];
  for (const [name, { sha, path }] of local) {
    if (permanent.has(name)) continue;
    let reason = "merged";
    if (path) reason = "in use";
    else if (remote.has(name)) reason = "remote branch exists";
    else if (!merged.has(name)) reason = "unique history";
    rows.push({ name, sha, reason });
  }
  return {
    development,
    rows,
    missing: [...permanent].filter((name) => !remote.has(name)),
    remote: [...remote.keys()].filter((name) => !permanent.has(name)),
  };
}

// An offline report is useful during work. A finish check must fetch every
// origin before pruning so a stale or incomplete clone cannot authorize it.
function refreshOrigin(git) {
  git(
    "fetch",
    "--prune",
    "--no-tags",
    "--no-recurse-submodules",
    "origin",
    "+refs/heads/*:refs/remotes/origin/*",
  );
}

function reportBranches(git, apply, log) {
  const audit = inspect(git);
  for (const name of audit.missing) log("MISSING  origin/" + name);
  if (apply && audit.missing.length)
    throw new Error(
      "A long-lived branch is missing on origin. Cleanup stopped.",
    );
  for (const name of audit.remote) log("REMOTE   " + name);
  for (const row of audit.rows) {
    const { name, sha, reason } = row;
    if (reason !== "merged" || !apply) {
      log(
        (reason === "merged" ? "ELIGIBLE " : "KEEP     ") +
          name +
          " (" +
          reason +
          ")",
      );
      continue;
    }
    const current = inspect(git);
    const tip = current.rows.find((candidate) => candidate.name === name);
    if (
      current.development !== audit.development ||
      tip?.sha !== sha ||
      tip.reason !== "merged"
    )
      throw new Error(
        "Branches changed during cleanup. Run branches:check again.",
      );
    // Keep Git's worktree, upstream and HEAD checks. Never force a deletion.
    git("branch", "-d", "--", name);
    log("PRUNED   " + name);
  }
  const result = apply ? inspect(git) : audit;
  log(
    `Extra branches: ${result.rows.length} local, ${result.remote.length} on origin.`,
  );
  return result;
}

export function branchHygiene(
  directory,
  { apply = false, refresh = false, log = console.log } = {},
) {
  const git = repository(directory);
  if (refresh || apply) refreshOrigin(git);
  return reportBranches(git, apply, log);
}

export function checkBranches(directory, flags, log = console.log) {
  const options = new Set(flags);
  const allowed = new Set([
    "--all",
    "--private",
    "--refresh",
    "--strict",
    "--apply",
  ]);
  if (
    flags.some((flag) => !allowed.has(flag)) ||
    options.size !== flags.length ||
    (options.has("--private") && options.has("--all"))
  ) {
    throw new Error(
      "Usage: branch-hygiene.mjs [--all | --private] [--refresh] [--strict] [--apply]",
    );
  }
  const entries = [];
  if (!options.has("--private"))
    entries.push(["Platform", repository(directory)]);
  if (options.has("--private") || options.has("--all"))
    entries.push([
      "Private plugins",
      repository(resolve(directory, "lib/plugins/private")),
    ]);
  const apply = options.has("--apply");
  const refresh = apply || options.has("--refresh") || options.has("--strict");
  if (refresh) for (const [, git] of entries) refreshOrigin(git);
  if (apply)
    for (const [name, git] of entries) {
      if (inspect(git).missing.length)
        throw new Error(
          name + " is missing a long-lived branch on origin. Cleanup stopped.",
        );
    }
  let clean = true;
  for (const [name, git] of entries) {
    log(name + (refresh ? " (refreshed)" : " (cached)"));
    const audit = reportBranches(git, apply, log);
    if (audit.missing.length || audit.remote.length || audit.rows.length)
      clean = false;
  }
  return !options.has("--strict") || clean;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    if (!checkBranches(root, process.argv.slice(2))) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
