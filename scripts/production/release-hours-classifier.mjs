import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  productionRef,
  ReleaseCheckError,
  safeFailureMessage,
} from "./app-release-checks.mjs";
import { applyHoursClassifier } from "./hours-classifier-db.mjs";
import { productionTransportConfig } from "./linked-bootstrap-transport.mjs";
import { resolveMaintenanceConnection } from "./maintenance-preflight.mjs";
import {
  productionRunReader,
  productionRunTarget,
  verifyProductionCheckout,
  verifyProductionRunAuthority,
} from "./production-run-authority.mjs";
import {
  managedBackupDigest,
  recoveryReceipt,
  verifyManagedBackup,
} from "./recovery-receipt.mjs";

const numericId = (value) =>
  /^[1-9][0-9]*$/u.test(value ?? "") && Number.isSafeInteger(Number(value));
const workflow = ".github/workflows/deploy-forward-migrations.yml";
const sha = /^[0-9a-f]{40}$/u;

export function classifierReleaseConfig(env) {
  const source = env.GITHUB_SHA;
  if (
    env.GITHUB_ACTIONS !== "true" ||
    env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
    env.GITHUB_REF !== "refs/heads/main" ||
    env.GITHUB_RUN_ATTEMPT !== "1" ||
    env.GITHUB_REPOSITORY !== productionRunTarget.repository ||
    env.GITHUB_WORKFLOW_REF !==
      `${productionRunTarget.repository}/${workflow}@refs/heads/main` ||
    !env.GH_TOKEN?.trim() ||
    env.GITHUB_REPOSITORY_ID !== String(productionRunTarget.repositoryId) ||
    env.SUPABASE_PROJECT_ID !== productionRef ||
    !sha.test(source ?? "") ||
    env.RELEASE_SHA !== source ||
    !sha.test(env.ACCEPTED_SHA ?? "") ||
    !numericId(env.GITHUB_RUN_ID) ||
    !numericId(env.COMPLETED_741_RUN) ||
    !/^[a-zA-Z0-9-]+$/u.test(env.GITHUB_ACTOR ?? "") ||
    env.CONFIRMATION !== `apply-hours-classifier-742:${source}` ||
    [
      env.PRODUCTION_APP_SHA,
      env.SCHEMA_ONLY_CONFIRMATION,
      env.PERFORMANCE_WAIVER_CONFIRMATION,
      env.PERFORMANCE_WAIVER_REASON,
      env.LOCAL_VALIDATION_CONFIRMATION,
      env.LOCAL_VALIDATION_REASON,
      env.LOCAL_VALIDATION_EVIDENCE,
    ].some(Boolean)
  )
    throw new ReleaseCheckError(
      "The classifier requires the exact accepted main release and protected Production dispatch.",
    );

  const recovery = recoveryReceipt({
    ...env,
    RECOVERY_CAPTURE_SHA256: managedBackupDigest(
      env.MANAGED_BACKUP_INSERTED_AT,
    ),
  });
  if (recovery.mode !== "managed-backup")
    throw new ReleaseCheckError(
      "The classifier release requires a managed backup acceptance.",
    );

  return {
    source,
    run: env.GITHUB_RUN_ID,
    actor: env.GITHUB_ACTOR,
    githubToken: env.GH_TOKEN,
    completedRun: env.COMPLETED_741_RUN,
    recovery,
    cwd: process.cwd(),
  };
}

export async function verifyCompletedOrganizationRelease(
  config,
  read,
  git = execFileSync,
) {
  const path = `/actions/runs/${config.completedRun}`;
  const [run, inventory] = await Promise.all([
    read(path),
    read(`${path}/attempts/1/jobs?per_page=100`),
  ]);
  const fromTrustedRepository = (repo) =>
    repo?.id === productionRunTarget.repositoryId &&
    repo.full_name === productionRunTarget.repository;
  if (
    run.id !== Number(config.completedRun) ||
    !fromTrustedRepository(run.repository) ||
    !fromTrustedRepository(run.head_repository) ||
    run.path !== ".github/workflows/deploy-schema.yml" ||
    run.event !== "workflow_dispatch" ||
    run.head_branch !== "main" ||
    !sha.test(run.head_sha ?? "") ||
    run.head_sha === config.source ||
    run.run_attempt !== 1 ||
    run.status !== "completed" ||
    run.conclusion !== "success" ||
    !Array.isArray(inventory.jobs) ||
    inventory.total_count !== inventory.jobs.length ||
    inventory.total_count > 100
  )
    throw new ReleaseCheckError(
      "The selected run is not a successful scoped 741 Production release.",
    );
  const jobs = inventory.jobs.filter(
    (job) => job.name === "Apply scoped organization permissions",
  );
  const job = jobs[0];
  if (
    jobs.length !== 1 ||
    job.run_id !== run.id ||
    job.head_sha !== run.head_sha ||
    job.run_attempt !== 1 ||
    job.status !== "completed" ||
    job.conclusion !== "success" ||
    !Array.isArray(job.steps) ||
    [
      "Run the release-owned organization cutover",
      "Confirm completed scoped release",
    ].some(
      (name) =>
        job.steps.filter(
          (step) =>
            step.name === name &&
            step.status === "completed" &&
            step.conclusion === "success",
        ).length !== 1,
    )
  )
    throw new ReleaseCheckError(
      "The 741 run lacks its successful terminal scoped release receipt.",
    );
  try {
    git(
      "git",
      [
        "--no-replace-objects",
        "merge-base",
        "--is-ancestor",
        run.head_sha,
        config.source,
      ],
      { cwd: config.cwd, stdio: "ignore" },
    );
  } catch {
    throw new ReleaseCheckError(
      "The completed 741 release is outside the current main history.",
    );
  }
  if (!Number.isSafeInteger(job.id) || job.id <= 0)
    throw new ReleaseCheckError("The completed 741 job identity is missing.");
  return job.id;
}

// The scoped controller logs its release ID beside the verified deployment.
// A successful resume on an already open build logs "inspected" and returns.
// Bind this authenticated job record to the database mark under the write lock.
export function completedOrganizationOwner(
  jobId,
  token,
  execute = execFileSync,
) {
  let log;
  const options = {
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 4 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      GH_TOKEN: token,
    },
  };
  try {
    // Recent gh versions require an opt-in for ANSI bytes even in a private pipe.
    const help = execute("gh", ["api", "--help"], options);
    const flags = help.includes("--allow-escape-sequences")
      ? ["--allow-escape-sequences"]
      : [];
    log = execute(
      "gh",
      [
        "api",
        "--hostname",
        "github.com",
        ...flags,
        `repos/${productionRunTarget.repository}/actions/jobs/${jobId}/logs`,
      ],
      options,
    );
  } catch {
    throw new ReleaseCheckError(
      "The completed 741 job log could not be verified.",
    );
  }
  const owners = new Set();
  for (const line of log.split(/\r?\n/u)) {
    const record = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z (\{.*\})$/u.exec(line);
    if (!record) continue;
    let data;
    try {
      data = JSON.parse(record[1]);
    } catch {
      continue;
    }
    if (
      data &&
      ["serving", "inspected"].includes(data.phase) &&
      data.state === "reopened-741" &&
      /^dpl_[A-Za-z0-9]+$/u.test(data.deployment ?? "") &&
      /^[a-f0-9]{64}$/u.test(data.releaseId ?? "")
    )
      owners.add(data.releaseId);
  }
  if (owners.size !== 1)
    throw new ReleaseCheckError(
      "The completed 741 job has no unambiguous reopened release owner.",
    );
  return [...owners][0];
}

export async function main(env = process.env) {
  const config = classifierReleaseConfig(env);
  const read = productionRunReader(config);
  verifyProductionCheckout(config);
  const verifyAuthority = () =>
    verifyProductionRunAuthority(config, read, Date.now(), workflow);
  await verifyAuthority();
  const job = await verifyCompletedOrganizationRelease(config, read);
  const organizationOwner = completedOrganizationOwner(job, config.githubToken);
  const backup = await verifyManagedBackup({
    insertedAt: config.recovery.insertedAt,
    token: env.SUPABASE_ACCESS_TOKEN,
  });
  const connection = await resolveMaintenanceConnection(
    productionTransportConfig(env),
  );
  const approval = await verifyAuthority();
  const result = await applyHoursClassifier({
    cwd: config.cwd,
    databaseUrl: connection.databaseUrl,
    organizationOwner,
  });
  return {
    ...result,
    source: config.source,
    accepted: env.ACCEPTED_SHA,
    completed741Run: config.completedRun,
    backup: backup.insertedAt,
    recoverySha256: config.recovery.sha256,
    ...approval,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main()
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => {
      console.error(safeFailureMessage(error));
      process.exitCode = 1;
    });
}
