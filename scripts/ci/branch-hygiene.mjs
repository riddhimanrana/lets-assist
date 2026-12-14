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
    remote: [...remote.keys()].filter((name) => !permanent.has(name)),
  };
}

// The audit is offline. Apply refreshes origin before deriving any candidates,
// skips published work and leaves all remote deletion to the merge workflow.
export function branchHygiene(
  directory,
  { apply = false, log = console.log } = {},
) {
  const git = repository(directory);
  if (apply)
    git(
      "fetch",
      "--prune",
      "--no-tags",
      "--no-recurse-submodules",
      "origin",
      "+refs/heads/*:refs/remotes/origin/*",
    );
  const audit = inspect(git);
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
  log(
    "Extra branches at inspection: " +
      audit.rows.length +
      " local, " +
      audit.remote.length +
      " on origin.",
  );
  return audit;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const flags = process.argv.slice(2);
  if (flags.some((flag) => !["--apply", "--private"].includes(flag))) {
    throw new Error("Usage: branch-hygiene.mjs [--private] [--apply]");
  }
  try {
    branchHygiene(
      flags.includes("--private") ? resolve(root, "lib/plugins/private") : root,
      {
        apply: flags.includes("--apply"),
      },
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
