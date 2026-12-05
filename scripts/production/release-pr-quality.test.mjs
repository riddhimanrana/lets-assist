import { expect, test } from "bun:test";
import { verifyFullCi } from "./app-release-checks.mjs";
const sha = "a".repeat(40);
const repository = "riddhimanrana/lets-assist";
const run = {
  path: ".github/workflows/ci.yml",
  event: "pull_request",
  head_sha: sha,
  repository: { id: 123, full_name: repository },
  head_repository: { full_name: repository },
  status: "completed",
  conclusion: "success",
  pull_requests: [
    {
      base: { ref: "main" },
      head: { sha, repo: { id: 123, name: "lets-assist" } },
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
