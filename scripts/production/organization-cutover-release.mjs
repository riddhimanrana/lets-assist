import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { productionRef, ReleaseCheckError } from "./app-release-checks.mjs";
import { productionRunTarget } from "./production-run-authority.mjs";
import { recoveryReceipt } from "./recovery-receipt.mjs";

const workflow = ".github/workflows/rehearse-organization-cutover.yml";
const deploymentId = /^dpl_[a-zA-Z0-9]+$/u;
const sha = /^[a-f0-9]{40}$/u;
// The hosted rehearsal runs the application and database controller. These
// Production-only routing files are verified on the current release candidate.
const newRoutingFiles = new Set([
  "scripts/production/organization-cutover-child-origins.mjs",
  "scripts/production/organization-cutover-child-origins.test.mjs",
  "scripts/production/organization-cutover-host-health.mjs",
  "scripts/production/organization-cutover-host-health.test.mjs",
]);
const productionControllerFiles = new Set([
  ...newRoutingFiles,
  "scripts/production/organization-cutover-release.mjs",
  "scripts/production/organization-cutover-release.test.mjs",
  "scripts/production/organization-cutover-vercel-provider.mjs",
  "scripts/production/organization-cutover-vercel-inventory.mjs",
  "scripts/production/organization-cutover-vercel-firewall.mjs",
  "scripts/production/organization-cutover-vercel.mjs",
  "scripts/production/organization-cutover-vercel.test.mjs",
]);
const must = (condition, message) => {
  if (!condition) throw new ReleaseCheckError(message);
};

export function organizationReleaseConfig(env) {
  const source = env.GITHUB_SHA;
  const accepted = env.ACCEPTED_SHA;
  const run = env.GITHUB_RUN_ID;
  let options;
  try {
    options = JSON.parse(env.ORGANIZATION_CUTOVER);
  } catch {
    throw new ReleaseCheckError(
      "Organization cutover options must be valid JSON.",
    );
  }
  must(
    options &&
      typeof options === "object" &&
      !Array.isArray(options) &&
      Object.keys(options).sort().join(",") ===
        "mode,previousDeployment,rehearsalRun" &&
      ["plan", "release"].includes(options.mode) &&
      deploymentId.test(options.previousDeployment) &&
      typeof options.rehearsalRun === "string" &&
      /^[1-9][0-9]{0,15}$/u.test(options.rehearsalRun) &&
      Number.isSafeInteger(Number(options.rehearsalRun)),
    "Invalid organization cutover mode, predecessor or rehearsal run.",
  );
  must(
    env.GITHUB_ACTIONS === "true" &&
      env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
      env.GITHUB_REF === "refs/heads/main" &&
      env.GITHUB_RUN_ATTEMPT === "1" &&
      env.GITHUB_REPOSITORY === productionRunTarget.repository &&
      env.GITHUB_REPOSITORY_ID === String(productionRunTarget.repositoryId) &&
      /^[1-9][0-9]*$/u.test(run ?? "") &&
      /^[a-zA-Z0-9-]+$/u.test(env.GITHUB_ACTOR ?? "") &&
      sha.test(source ?? "") &&
      sha.test(accepted ?? "") &&
      env.SUPABASE_PROJECT_ID === productionRef &&
      env.PRODUCTION_DEPLOY_CONFIRMATION ===
        `deploy-organization-permissions:${productionRef}` &&
      !env.HOSTED_ACCEPTANCE_WAIVER &&
      !env.HOSTED_ACCEPTANCE_WAIVER_REASON,
    "This operation requires the protected main release and its exact Development source.",
  );
  const recovery = recoveryReceipt(env);
  must(
    recovery.mode === "managed-backup",
    "Select the Supabase managed recovery point for this cutover.",
  );
  const releaseId = createHash("sha256")
    .update(
      JSON.stringify([
        "organization-permissions-740-741-v1",
        productionRunTarget.repositoryId,
        productionRef,
        source,
        accepted,
        options.previousDeployment,
      ]),
    )
    .digest("hex");
  if (options.mode === "release") {
    must(
      env.APPLICATION_WRITES_BLOCKED_CONFIRMATION ===
        `pause-organization-enrollment:${source}`,
      "The enrollment pause must be bound to this release source.",
    );
    must(
      env.EXTERNAL_WRITERS_CONFIRMATION ===
        `external-enrollment-writers-held:${source}:${options.previousDeployment}`,
      "The release requires a source-bound hold on external enrollment writers.",
    );
  }
  return {
    ...options,
    source,
    accepted,
    run,
    actor: env.GITHUB_ACTOR,
    releaseId,
    recovery,
  };
}

function verifyRehearsedTree(rehearsed, accepted, cwd) {
  if (rehearsed === accepted) return;
  const git = (...args) =>
    execFileSync("git", ["--no-replace-objects", ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  let diff;
  try {
    git("merge-base", "--is-ancestor", rehearsed, accepted);
    diff = git(
      "diff-tree",
      "-r",
      "-t",
      "--no-commit-id",
      "--no-renames",
      "--no-abbrev",
      "--ignore-submodules=none",
      "--raw",
      "-z",
      rehearsed,
      accepted,
      "--",
    );
  } catch {
    throw new ReleaseCheckError(
      "Cannot verify the rehearsed commit as an ancestor of the accepted Development source.",
    );
  }
  // Include trees so an added empty directory or changed entry type is visible.
  // Only the parent tree IDs and regular file contents may differ.
  const records = diff.split("\0");
  records.pop(); // Git terminates each pair with NUL.
  for (let i = 0; i < records.length; i += 2) {
    const path = records[i + 1];
    const change = records[i];
    const parentTree = path === "scripts" || path === "scripts/production";
    must(
      (parentTree &&
        /^:040000 040000 [a-f0-9]{40} [a-f0-9]{40} M$/u.test(change)) ||
        (productionControllerFiles.has(path) &&
          /^:100644 100644 [a-f0-9]{40} [a-f0-9]{40} M$/u.test(change)) ||
        (newRoutingFiles.has(path) &&
          /^:000000 100644 0{40} [a-f0-9]{40} A$/u.test(change)),
      "The accepted Development source includes changes outside the rehearsed controller correction.",
    );
  }
}

export async function verifyOrganizationRehearsal(read, config) {
  const path = `/actions/runs/${config.rehearsalRun}`;
  const [run, jobs] = await Promise.all([
    read(path),
    read(`${path}/jobs?filter=latest&per_page=100`),
  ]);
  const wrapper =
    run.path === ".github/workflows/platform-hosted-development.yml";
  const title =
    /^Rehearse organization cutover [a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
  must(
    run.id === Number(config.rehearsalRun) &&
      run.repository?.id === productionRunTarget.repositoryId &&
      run.head_repository?.id === productionRunTarget.repositoryId &&
      (run.path === workflow || wrapper) &&
      title.test(run.display_title) &&
      run.head_branch === "development" &&
      sha.test(run.head_sha ?? "") &&
      sha.test(config.accepted ?? "") &&
      run.event === "workflow_dispatch" &&
      run.status === "completed" &&
      run.conclusion === "success" &&
      Number.isSafeInteger(run.run_attempt) &&
      run.run_attempt > 0,
    "The selected run is not a completed, successful hosted Development organization rehearsal.",
  );
  must(
    Array.isArray(jobs.jobs) &&
      jobs.total_count === jobs.jobs.length &&
      jobs.total_count <= 100,
    "The hosted rehearsal job inventory is incomplete.",
  );
  const jobName = wrapper
    ? "Organization enrollment rehearsal / Verify hosted organization cutover"
    : "Verify hosted organization cutover";
  const receipts = jobs.jobs.filter((job) => job.name === jobName);
  must(
    receipts.length === 1 &&
      receipts[0].head_sha === run.head_sha &&
      receipts[0].run_id === run.id &&
      receipts[0].run_attempt === run.run_attempt &&
      receipts[0].status === "completed" &&
      receipts[0].conclusion === "success",
    "The hosted rehearsal lacks its completed cutover verification job.",
  );
  verifyRehearsedTree(run.head_sha, config.accepted, config.cwd);
  if (run.head_sha !== config.accepted)
    console.info(
      `Hosted organization rehearsal ${run.id} passed on ${run.head_sha}. Verified identical rehearsal inputs on accepted Development ${config.accepted}.`,
    );
}

export const enrollmentDrainQuery = `BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';
SELECT json_build_object(
 'pendingDeliveries', (SELECT count(*) FROM public.organization_invitations
  WHERE email_delivery_status = 'pending' AND last_email_attempt_at IS NOT NULL),
 'openImports', (SELECT count(*) FROM public.organization_contact_import_jobs
  WHERE status IN ('pending','processing')));
COMMIT;`;

export function verifyEnrollmentDrain(result) {
  const { pendingDeliveries, openImports } = JSON.parse(result);
  must(
    pendingDeliveries === 0 && openImports === 0,
    "An invitation delivery or contact import is unresolved. Reconcile it before continuing.",
  );
}

// Each database call opens a fresh session. A rejected or uncertain operation
// exits here. A subsequent approved run re-observes the same release ownership.
export async function runOrganizationRelease(config, services) {
  const {
    verifyAuthority,
    verifyDevelopment,
    verifyBackup,
    database,
    hosting,
    verifyDrain,
    waitForLegacyInvocations,
    record,
  } = services;
  await verifyAuthority();
  await verifyDevelopment();
  await verifyBackup();
  let { state } = await database("inspect");
  must(
    ["clean-740", "guarded-740", "guarded-741", "reopened-741"].includes(state),
    "This database has no recognized transition for the selected release.",
  );
  const current = await hosting.current();
  record("inspected", { state, deployment: current.id });
  must(
    current.kind === "predecessor"
      ? state === "clean-740"
      : current.kind === "held" ||
          (current.kind === "open" && state === "reopened-741"),
    "The serving deployment disagrees with the release-owned database state.",
  );
  if (current.kind === "predecessor") await hosting.preflight();
  if (config.mode === "plan") return { state, deployment: current.id };
  if (current.kind === "open") {
    await hosting.verifyRetired();
    return { state, deployment: current.id };
  }
  await verifyAuthority();
  const held = await hosting.hold(current);
  record("enrollment-paused", { state, deployment: held.id });
  await verifyAuthority();
  const retirement = await hosting.retire(held);
  record("legacy-admission-closed", { retired: retirement.count });
  if (state !== "reopened-741") {
    await waitForLegacyInvocations(retirement);
    // After the upper bound on admitted invocations, verify the same firewall
    // revision, deployment inventory and held alias, then inspect durable work.
    const verifyHold = async () => {
      await verifyAuthority();
      await verifyBackup();
      await hosting.verifyRetired(held, retirement);
      await verifyDrain();
    };
    for (const [operation, before, after] of [
      ["install", "clean-740", "guarded-740"],
      ["apply", "guarded-740", "guarded-741"],
      ["reopen", "guarded-741", "reopened-741"],
    ]) {
      if (state !== before) continue;
      await verifyHold();
      const observed = await database(operation);
      must(
        observed.state === after,
        "The scoped database transition returned an unexpected state.",
      );
      state = observed.state;
      record(operation, { state });
    }
  }
  // An open immutable URL is itself a writer. Stage it only after verifying
  // canonical schema 741 and removing this release's own database guard.
  await verifyAuthority();
  await hosting.verifyRetired(held, retirement);
  must(
    (await database("inspect")).state === "reopened-741",
    "Enrollment can open only on the release-owned 741 schema.",
  );
  const opened = await hosting.open(held);
  const served = await hosting.current();
  must(
    served.kind === "open" && served.id === opened.id,
    "The Production domain did not verify on the open build.",
  );
  await hosting.verifyRetired();
  record("serving", { state, deployment: served.id });
  return { state, deployment: served.id };
}
