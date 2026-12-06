import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  ReleaseCheckError,
  safeFailureMessage,
} from "./app-release-checks.mjs";
import {
  productionRunReader,
  productionRunTarget,
  verifyProductionReview,
} from "./production-run-authority.mjs";

// IDs from the protected December 6 release and its subsequent read-only plan.
// These identify one incident. No dispatch input can select a different one.
export const incident = Object.freeze({
  source: "977db20f12be26d24019118b911c7e7691ce480e",
  accepted: "1d0b45e666270c479ee40720a01b06f0f8ad069d",
  releaseId: "c9cfdf4e8874a50125176379b3a5ddb687e1b95160cdb13682a51436b7a661bf",
  previousDeployment: "dpl_HfnHzRpGNr8H48mnfmaRKYBzyGtT",
  held: "dpl_BvRVhfWomia4Tq8zCj8F64tvFpFo",
  failed: Object.freeze(["47625126661", "47625854151", "47626664118"]),
  plan: "47628335417",
  rehearsalRun: "47606060689",
  wafRevision: 3,
  wafPolicy: "3d8be794e201d3c925dc9247848e1da9a9d7d7be568fe12fa9f95f3579d39052",
});
export const proofWorkflow = ".github/workflows/reconcile-dec6-rollback.yml";
export const proofJob = "Reconcile the December 6 Production rollback";
export const proofStep =
  "Verify the historical release and restored Production state";
const proofRuns =
  "/actions/workflows/reconcile-dec6-rollback.yml/runs?branch=main&event=workflow_dispatch&status=success&per_page=100";

export function requireEvidence(condition, message) {
  if (!condition) throw new ReleaseCheckError(message);
}

export function checkRun(run, id, source, path, conclusion) {
  const own = (repo) =>
    repo?.id === productionRunTarget.repositoryId &&
    repo.full_name === productionRunTarget.repository;
  requireEvidence(
    /^[1-9][0-9]*$/u.test(id) &&
      Number.isSafeInteger(Number(id)) &&
      run.id === Number(id) &&
      run.run_attempt === 1 &&
      own(run.repository) &&
      own(run.head_repository) &&
      run.event === "workflow_dispatch" &&
      run.head_branch === "main" &&
      run.path === path &&
      /^[0-9a-f]{40}$/u.test(source) &&
      run.head_sha === source &&
      run.status === "completed" &&
      run.conclusion === conclusion &&
      Number.isSafeInteger(run.actor?.id) &&
      run.actor.id > 0 &&
      run.actor.login &&
      run.actor.id === run.triggering_actor?.id &&
      run.actor.login === run.triggering_actor.login,
    "Workflow run identity, attempt, source or conclusion differs.",
  );
}

export function completedJob(jobs, run, name, conclusion) {
  requireEvidence(
    Array.isArray(jobs.jobs) && jobs.total_count === jobs.jobs.length,
    "Incomplete GitHub job inventory.",
  );
  const matches = jobs.jobs.filter((job) => job.name === name);
  const [job] = matches;
  requireEvidence(
    matches.length === 1 &&
      Number.isSafeInteger(job.id) &&
      job.id > 0 &&
      job.run_id === run.id &&
      job.run_attempt === 1 &&
      job.head_sha === run.head_sha &&
      job.status === "completed" &&
      job.conclusion === conclusion,
    `Missing, ambiguous or changed job: ${name}.`,
  );
  return job;
}

export function requireStep(job, name, conclusion) {
  const steps = job.steps?.filter((step) => step.name === name);
  requireEvidence(
    steps?.length === 1 &&
      steps[0].status === "completed" &&
      steps[0].conclusion === conclusion,
    `Missing, ambiguous or changed job step: ${name}.`,
  );
}

export async function successfulProofs(read) {
  const page = await read(proofRuns);
  requireEvidence(
    Array.isArray(page.workflow_runs) &&
      page.total_count === page.workflow_runs.length,
    "Incomplete reconciliation run inventory.",
  );
  return page.workflow_runs;
}

export function checkProofSource(proof, candidate, cwd) {
  try {
    const git = (...args) =>
      execFileSync("git", ["--no-replace-objects", ...args], {
        cwd,
        stdio: ["ignore", "pipe", "pipe"],
        encoding: "utf8",
      }).trim();
    requireEvidence(
      git("rev-parse", "HEAD") === candidate,
      "Gate checkout changed.",
    );
    git("merge-base", "--is-ancestor", incident.source, proof);
    git("merge-base", "--is-ancestor", proof, candidate);
    // Preserve a terminal historical proof across subsequent releases. Refuse a
    // different workflow or incident verifier claiming the same job/step names.
    git(
      "diff",
      "--exit-code",
      "--no-ext-diff",
      proof,
      candidate,
      "--",
      proofWorkflow,
      "scripts/production/reconcile-dec6-rollback.mjs",
      "scripts/production/dec6-rollback-receipt.mjs",
    );
  } catch {
    throw new ReleaseCheckError(
      "Reconciliation source is outside the trusted main history or the verifier changed.",
    );
  }
}

export async function recognizeRollback(
  { id, attempt, source, candidate, cwd },
  read,
  verifySource = checkProofSource,
) {
  requireEvidence(
    incident.failed.includes(id) &&
      attempt === "1" &&
      source === incident.source,
    "This attempt is outside the December 6 rollback.",
  );
  const runs = await successfulProofs(read);
  requireEvidence(
    runs.length === 1,
    "A unique successful December 6 reconciliation is required.",
  );
  const proof = runs[0];
  const path = `/actions/runs/${proof.id}`;
  const [run, jobs, environment, approvals] = await Promise.all([
    read(path),
    read(`${path}/attempts/1/jobs?per_page=100`),
    read("/environments/production"),
    read(`${path}/approvals`),
  ]);
  checkRun(run, String(proof.id), proof.head_sha, proofWorkflow, "success");
  verifySource(run.head_sha, candidate, cwd);
  verifyProductionReview(run, environment, approvals);
  requireEvidence(
    jobs.total_count === 1,
    "Unexpected reconciliation workflow job set.",
  );
  requireStep(
    completedJob(jobs, run, proofJob, "success"),
    proofStep,
    "success",
  );
  return run.id;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [id, attempt, source] = process.argv.slice(2);
    const proof = await recognizeRollback(
      {
        id,
        attempt,
        source,
        candidate: process.env.GITHUB_SHA,
        cwd: process.cwd(),
      },
      productionRunReader({ githubToken: process.env.GH_TOKEN }),
    );
    console.log(
      `Accepted December 6 rollback reconciliation run ${proof} for ${id}/${attempt}.`,
    );
  } catch (error) {
    console.error(safeFailureMessage(error));
    process.exitCode = 1;
  }
}
