import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { branchHygiene, checkBranches } from "./branch-hygiene.mjs";

test("offline audit and local pruning preserve active, published, unique and permanent branches", () => {
  const directory = mkdtempSync(join(tmpdir(), "branch-policy-"));
  const cwd = join(directory, "root");
  const origin = join(directory, "origin.git");
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      },
    }).trim();
  const silent = { log() {} };
  try {
    mkdirSync(cwd);
    git("init", "--initial-branch=development");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    git("commit", "--allow-empty", "-m", "base");
    git("init", "--bare", origin);
    git("remote", "add", "origin", origin);
    for (const name of [
      "main",
      "done",
      "published",
      "other-worktree",
      "stale-remote",
      "active",
    ])
      git("branch", name);
    git("push", "origin", "development", "main", "published", "stale-remote");
    git("worktree", "add", join(directory, "other"), "other-worktree");
    git("switch", "-c", "unique");
    git("commit", "--allow-empty", "-m", "save me");
    const unique = git("rev-parse", "HEAD");
    git("switch", "active");
    writeFileSync(join(cwd, "dirty"), "preserve");
    git("--git-dir=" + origin, "update-ref", "-d", "refs/heads/stale-remote");
    const before = branchHygiene(cwd, silent);
    expect(before.remote).toEqual(["published", "stale-remote"]);
    expect(
      before.rows
        .filter((row) => row.reason === "merged")
        .map((row) => row.name),
    ).toEqual(["done"]);
    expect(git("branch", "--list", "done")).toBe("done");
    const report = branchHygiene(cwd, { ...silent, apply: true });
    expect(report.remote).toEqual(["published"]);
    expect(git("branch", "--format=%(refname:short)").split("\n")).toEqual([
      "active",
      "development",
      "main",
      "other-worktree",
      "published",
      "unique",
    ]);
    expect(git("rev-parse", "unique")).toBe(unique);
    expect(git("status", "--short")).toBe("?? dirty");
    expect(
      git("--git-dir=" + origin, "branch", "--format=%(refname:short)").split(
        "\n",
      ),
    ).toEqual(["development", "main", "published"]);
    const repeat = branchHygiene(cwd, { ...silent, apply: true });
    expect(repeat.rows.some((row) => row.reason === "merged")).toBe(false);
    const nested = join(cwd, "uninitialized");
    mkdirSync(nested);
    expect(() => branchHygiene(nested, { ...silent, apply: true })).toThrow(
      "Initialize",
    );
    git("--git-dir=" + origin, "update-ref", "-d", "refs/heads/development");
    git("branch", "keep-without-base");
    expect(() => branchHygiene(cwd, { ...silent, apply: true })).toThrow();
    expect(git("branch", "--list", "keep-without-base")).toBe(
      "keep-without-base",
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("finish refreshes both origins, checks both before cleanup and fails while any exception remains", () => {
  const temp = mkdtempSync(join(tmpdir(), "both-branches-"));
  const project = join(temp, "root");
  const plugin = join(project, "lib/plugins/private");
  const silent = () => {};
  const git = (cwd, ...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      },
    }).trim();
  const origin = (cwd) =>
    join(temp, cwd === project ? "public.git" : "private.git");
  const init = (cwd) => {
    mkdirSync(cwd, { recursive: true });
    git(cwd, "init", "--initial-branch=development");
    git(
      cwd,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "-m",
      "base",
    );
    git(cwd, "init", "--bare", origin(cwd));
    git(cwd, "remote", "add", "origin", origin(cwd));
    git(cwd, "branch", "main");
    git(cwd, "branch", "merged");
    git(cwd, "push", "origin", "development", "main");
  };
  const finish = () =>
    checkBranches(project, ["--all", "--apply", "--strict"], silent);
  try {
    init(project);
    expect(() => finish()).toThrow();
    init(plugin);
    git(origin(plugin), "update-ref", "-d", "refs/heads/main");
    expect(() => finish()).toThrow("missing");
    expect(git(project, "branch", "--list", "merged")).toBe("merged");
    git(plugin, "push", "origin", "main", "merged");
    expect(finish()).toBe(false);
    expect(git(project, "branch", "--list", "merged")).toBe("");
    expect(git(plugin, "branch", "--list", "merged")).toBe("merged");
    git(origin(plugin), "update-ref", "-d", "refs/heads/merged");
    expect(
      checkBranches(project, ["--all", "--refresh", "--strict"], silent),
    ).toBe(false);
    expect(git(plugin, "branch", "--list", "merged")).toBe("merged");
    expect(finish()).toBe(true);
    expect(finish()).toBe(true);
    git(origin(project), "branch", "elsewhere", "development");
    expect(checkBranches(project, ["--all", "--strict"], silent)).toBe(false);
    expect(checkBranches(project, ["--private", "--strict"], silent)).toBe(
      true,
    );
    expect(() =>
      checkBranches(project, ["--private", "--all"], silent),
    ).toThrow("Usage");
    expect(() => checkBranches(project, ["--force"], silent)).toThrow("Usage");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}, 20000);
