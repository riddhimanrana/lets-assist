import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  isDevelopmentReleaseCommitMessage,
  shouldRunVercelBuild,
} from "./vercel-build-policy.mjs";

const repositoryRoot = join(import.meta.dir, "..");

function readRepositoryFile(path: string) {
  return readFileSync(join(repositoryRoot, path), "utf8");
}

describe("Vercel build policy", () => {
  test("allows only an exact Production release override", () => {
    const source = {
      branch: "main",
      commitMessage: "release",
      environment: "production",
      commitSha: "a".repeat(40),
      explicitReleaseSha: "a".repeat(40),
    };
    expect(shouldRunVercelBuild(source)).toBe(true);
    for (const override of [
      { environment: "preview" },
      { explicitReleaseSha: "b".repeat(40) },
      { explicitReleaseSha: "" },
      { commitSha: undefined },
    ]) {
      expect(shouldRunVercelBuild({ ...source, ...override })).toBe(false);
    }
  });
  test("permits an exact operator-selected Development Preview only", () => {
    const source = {
      branch: "development",
      environment: "preview",
      commitMessage: "ordinary merge",
      commitSha: "a".repeat(40),
      explicitDevelopmentSha: "a".repeat(40),
    };
    expect(shouldRunVercelBuild(source)).toBe(true);
    for (const patch of [
      { branch: "main" },
      { branch: "codex/feature" },
      { environment: "production" },
      { explicitDevelopmentSha: "b".repeat(40) },
      { explicitDevelopmentSha: "" },
      { commitSha: undefined },
    ]) {
      expect(shouldRunVercelBuild({ ...source, ...patch })).toBe(false);
    }
  });

  test("holds Production Git pushes and builds explicit non-Git deployments", () => {
    expect(
      shouldRunVercelBuild({ branch: "main", commitMessage: "release" }),
    ).toBe(false);
    expect(
      shouldRunVercelBuild({ branch: undefined, commitMessage: undefined }),
    ).toBe(true);
  });

  test("skips feature branches before dependency installation", () => {
    expect(
      shouldRunVercelBuild({
        branch: "codex/csf-record-connection",
        commitMessage: "fix(csf): connect the selected record",
      }),
    ).toBe(false);
  });

  test("skips ordinary Development commits", () => {
    expect(
      shouldRunVercelBuild({
        branch: "development",
        commitMessage: "fix(csf): polish member connection",
      }),
    ).toBe(false);
  });

  test("builds an explicitly marked Development release", () => {
    expect(
      shouldRunVercelBuild({
        branch: "development",
        commitMessage:
          "release(csf): scale candidate [deploy-development]\n\nReviewed tree",
      }),
    ).toBe(true);
  });

  test("builds a merged CSF integration branch", () => {
    expect(
      shouldRunVercelBuild({
        branch: "development",
        commitMessage:
          "Merge pull request #445 from riddhimanrana/codex/csf-integration-20260901\n\nCSF release candidate",
      }),
    ).toBe(true);
  });

  test("a marked PR title starts Preview and acceptance on a normal GitHub merge", () => {
    const merge = "Merge pull request #962 from riddhimanrana/fix/release";
    expect(
      isDevelopmentReleaseCommitMessage(
        merge + "\n\n[deploy-development] Release fixes",
      ),
    ).toBe(true);
    expect(
      isDevelopmentReleaseCommitMessage(
        merge + "\n\nOrdinary title\n\n[deploy-development] Release later",
      ),
    ).toBe(false);
  });

  test("ignores markers in ordinary commit bodies", () => {
    expect(
      isDevelopmentReleaseCommitMessage(
        "fix(csf): ordinary change\n\n[deploy-development]",
      ),
    ).toBe(false);
    expect(
      isDevelopmentReleaseCommitMessage(
        "fix(csf): ordinary change\n\nMerge pull request #445 from riddhimanrana/codex/csf-integration-20260901",
      ),
    ).toBe(false);
    expect(
      isDevelopmentReleaseCommitMessage(
        "Merge pull request #445 from riddhimanrana/codex/csf-integration",
      ),
    ).toBe(false);
  });

  test("does not treat an arbitrary pull request merge as an integration release", () => {
    expect(
      shouldRunVercelBuild({
        branch: "development",
        commitMessage:
          "Merge pull request #446 from riddhimanrana/codex/csf-copy-polish\n\nCopy fix",
      }),
    ).toBe(false);
  });

  test("uses Vercel's zero-to-skip and one-to-build exit contract", () => {
    const script = join(repositoryRoot, "scripts/vercel-build-policy.mjs");
    const run = (commitMessage: string) =>
      spawnSync("node", [script], {
        encoding: "utf8",
        env: {
          NODE_ENV: "test",
          PATH: process.env.PATH ?? "",
          VERCEL_GIT_COMMIT_MESSAGE: commitMessage,
          VERCEL_GIT_COMMIT_REF: "development",
        },
      });

    const skipped = run("ordinary commit");
    const built = run("release [deploy-development]");

    expect(skipped.status).toBe(0);
    expect(skipped.stdout).toContain("skip this Git revision");
    expect(built.status).toBe(1);
    expect(built.stdout).toContain("continue");
  });

  test("keeps repository and hosted acceptance controls on one marker", () => {
    const vercel = JSON.parse(readRepositoryFile("vercel.json")) as {
      git?: { deploymentEnabled?: Record<string, boolean> };
      ignoreCommand?: string;
    };
    const acceptance = readRepositoryFile(
      ".github/workflows/platform-hosted-development.yml",
    );
    const deploymentGuide = readRepositoryFile(
      "docs/development/deployment.md",
    );

    expect(vercel.git?.deploymentEnabled).toEqual({
      "*": false,
      development: true,
      main: false,
    });
    expect(vercel.ignoreCommand).toBe("node scripts/vercel-build-policy.mjs");
    expect(acceptance).toContain("isDevelopmentReleaseCommitMessage");
    expect(acceptance).toContain("needs: release-selection");
    expect(deploymentGuide).toMatch(/one\s+integration pull request/u);
    expect(deploymentGuide).toMatch(/one\s+Production pull\s+request/u);
  });

  test("keeps the root runtime on the Node 24 LTS line supported by Vercel", () => {
    const packageJson = JSON.parse(readRepositoryFile("package.json")) as {
      engines?: { node?: string };
    };
    const pinnedVersion = readRepositoryFile(".node-version").trim();

    expect(pinnedVersion).toMatch(/^24\.[0-9]+\.[0-9]+$/u);
    expect(packageJson.engines?.node).toBe(">=24.21.0 <25");
  });
});
