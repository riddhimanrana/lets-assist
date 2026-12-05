import { expect, test } from "bun:test";
import { verifyFullCi } from "./app-release-checks.mjs";
const sha = "a".repeat(40);
const repository = "riddhimanrana/lets-assist";
const run = {
  path: ".github/workflows/ci.yml",
  event: "pull_request",
  head_sha: sha,
  head_branch: "development",
  repository: { id: 123, full_name: repository },
  head_repository: { id: 123, full_name: repository },
  status: "completed",
  conclusion: "success",
  pull_requests: [
    {
      base: { ref: "main", repo: { id: 123 } },
      head: { ref: "development", sha, repo: { id: 123, name: "lets-assist" } },
    },
  ],
};
function request(candidate) {
  return async (path) =>
    path.startsWith("actions/")
      ? candidate
      : {
          total_count: 2,
          check_runs: ["full-quality", "db-replay-validation"].map(
            (name, id) => ({
              name,
              id,
              app: { slug: "github-actions" },
              status: "completed",
              conclusion: "success",
              details_url: `https://github.com/${repository}/actions/runs/42/job/${id}`,
            }),
          ),
        };
}
test("exact same-repository release PR can supply full validation", async () => {
  expect(await verifyFullCi(request(run), sha, repository)).toBe("42");
});
test("wrong base, fork, stale head and failed run cannot authorize release", async () => {
  for (const candidate of [
    { ...run, conclusion: "failure" },
    { ...run, head_sha: "b".repeat(40) },
    { ...run, pull_requests: [] },
    {
      ...run,
      pull_requests: [
        { ...run.pull_requests[0], base: { ref: "development" } },
      ],
    },
    {
      ...run,
      pull_requests: [
        {
          ...run.pull_requests[0],
          head: { sha, repo: { id: 999, name: "lets-assist" } },
        },
      ],
    },
  ])
    await expect(
      verifyFullCi(request(candidate), sha, repository),
    ).rejects.toThrow();
});

const release = "c".repeat(40);
const merged = {
  ...run.pull_requests[0],
  state: "closed",
  merge_commit_sha: release,
  merged_at: "2026-12-05T22:14:17Z",
};
const afterMerge =
  (pulls, candidate = { ...run, pull_requests: [] }) =>
  (path) =>
    path === `commits/${release}/pulls?per_page=100`
      ? pulls
      : request(candidate)(path);

test("a merged release can reuse full CI after GitHub drops its live PR association", async () => {
  expect(
    await verifyFullCi(afterMerge([merged]), sha, repository, release),
  ).toBe("42");
});

test("a stale or unrelated PR cannot stand in for the merged release", async () => {
  for (const invalid of [
    { ...merged, state: "open" },
    { ...merged, merged_at: null },
    { ...merged, merge_commit_sha: "d".repeat(40) },
    { ...merged, base: { ...merged.base, ref: "development" } },
    { ...merged, base: { ...merged.base, repo: { id: 321 } } },
    { ...merged, head: { ...merged.head, ref: "feature" } },
    { ...merged, head: { ...merged.head, sha: release } },
    { ...merged, head: { ...merged.head, repo: { id: 321 } } },
  ])
    await expect(
      verifyFullCi(afterMerge([invalid], run), sha, repository, release),
    ).rejects.toThrow();
  await expect(
    verifyFullCi(afterMerge([], run), sha, repository, release),
  ).rejects.toThrow();
});
