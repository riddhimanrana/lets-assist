import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  productionRef,
  ReleaseCheckError,
  safeFailureMessage,
} from "./app-release-checks.mjs";
import {
  incident,
  proofWorkflow,
  requireEvidence,
  checkRun,
  completedJob,
  requireStep,
  successfulProofs,
} from "./dec6-rollback-receipt.mjs";
import {
  productionRunReader,
  productionRunTarget,
  verifyProductionCheckout,
  verifyProductionReview,
  verifyProductionRunAuthority,
} from "./production-run-authority.mjs";
import {
  productionMaintenanceConfig,
  resolveMaintenanceConnection,
} from "./maintenance-preflight.mjs";
import { verifyOrganizationRehearsal } from "./organization-cutover-release.mjs";
import { verifyRestoredFirewall } from "./organization-cutover-vercel-firewall.mjs";
import {
  ownedMode,
  verifyUnservedStages,
} from "./organization-cutover-vercel-inventory.mjs";
import {
  root,
  vercelProvider,
} from "./organization-cutover-vercel-provider.mjs";

const deployWorkflow = ".github/workflows/deploy-schema.yml";
const repo = productionRunTarget.repository;

export function readHistoricalJobLog(id, execute = execFileSync) {
  // gh follows GitHub's signed GET redirect. Recent versions also reject ANSI
  // in piped responses by default. Only consume its bounded output in memory.
  const options = {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 8 * 1024 * 1024,
    timeout: 45_000,
  };
  try {
    const help = execute("gh", ["api", "--help"], options);
    const flags = help.includes("--allow-escape-sequences")
      ? ["--allow-escape-sequences"]
      : [];
    return execute(
      "gh",
      [
        "api",
        "--hostname",
        "github.com",
        ...flags,
        `repos/${repo}/actions/jobs/${id}/logs`,
      ],
      options,
    );
  } catch {
    throw new ReleaseCheckError(
      "The original GitHub job log could not be read.",
    );
  }
}

export function verifyPhaseLog(text, expected) {
  const records = [];
  for (const line of text.split(/\r?\n/u)) {
    const match = /^\d{4}-\d{2}-\d{2}T\S+ (\{"releaseId":.*)$/u.exec(line);
    if (match) records.push(JSON.parse(match[1]));
  }
  requireEvidence(
    isDeepStrictEqual(records, expected),
    "Historical cutover phase records are missing, ambiguous or differ from the pinned release.",
  );
}

const historicalPhases = (id) => {
  const inspect = (deployment) => ({
    releaseId: incident.releaseId,
    phase: "inspected",
    state: "clean-740",
    deployment,
  });
  const held = inspect(incident.held);
  if (id === incident.plan) return [held];
  const first = inspect(
    id === incident.failed[0] ? incident.previousDeployment : incident.held,
  );
  if (id === incident.failed[0]) return [first, first];
  return [first, first, { ...held, phase: "enrollment-paused" }];
};

export async function verifyHistory(
  id,
  environment,
  github,
  log = readHistoricalJobLog,
) {
  const plan = id === incident.plan;
  requireEvidence(
    plan || incident.failed.includes(id),
    "Unknown original attempt.",
  );
  const path = `/actions/runs/${id}`;
  const [run, jobs, reviews] = await Promise.all([
    github(path),
    github(`${path}/attempts/1/jobs?per_page=100`),
    github(`${path}/approvals`),
  ]);
  const conclusion = plan ? "success" : "failure";
  checkRun(run, id, incident.source, deployWorkflow, conclusion);
  const review = verifyProductionReview(run, environment, reviews);
  for (const prerequisite of [
    "Require prior Production reconciliations",
    "Platform release gates",
    "Hosted Development acceptance",
    "Validate Migrations",
  ]) {
    completedJob(jobs, run, prerequisite, "success");
  }
  completedJob(jobs, run, "Deploy to Production", "skipped");
  const job = completedJob(
    jobs,
    run,
    "Apply scoped organization permissions",
    conclusion,
  );
  requireStep(job, "Verify Vercel project and competing releases", "success");
  requireStep(job, "Inspect the scoped release and recovery state", "success");
  requireStep(
    job,
    "Run the release-owned organization cutover",
    plan ? "skipped" : "failure",
  );
  requireStep(job, "Confirm completed scoped release", "skipped");
  verifyPhaseLog(await log(job.id), historicalPhases(id));
  return { run: id, attempt: 1, job: job.id, ...review };
}

export async function verifyRollbackHosting(
  api,
  verifyWaf = verifyRestoredFirewall,
) {
  const { project } = await api.binding();
  const op = project.lastAliasRequest;
  requireEvidence(
    project.targets?.production?.id === incident.previousDeployment &&
      op?.type === "rollback" &&
      op.jobStatus === "succeeded" &&
      op.fromDeploymentId === incident.held &&
      op.toDeploymentId === incident.previousDeployment,
    "The current project target or last alias operation differs from the completed rollback.",
  );
  const route = await api.publicRoutes();
  const previous = route.d;
  requireEvidence(
    previous.id === incident.previousDeployment &&
      previous.target === "production" &&
      previous.readyState === "READY" &&
      previous.gitSource?.type === "github" &&
      previous.gitSource.sha === root.predecessorSha &&
      String(previous.gitSource.repoId) === root.repo,
    "The public deployment differs from the verified predecessor Git source.",
  );
  await api.verifyHostAlias(root.apex, previous);
  if (!route.wwwRedirect) await api.verifyHostAlias(root.www, previous);
  else await api.wwwRedirect(route.wwwCode);
  const held = await api.detail(incident.held);
  requireEvidence(
    held.id === incident.held &&
      held.readyState === "READY" &&
      held.target === "production" &&
      held.autoAssignCustomDomains === false &&
      ownedMode(held, incident) === "paused" &&
      held.meta.appOnlyReleaseRun === incident.failed[0],
    "The rollback origin is not the pinned paused release stage.",
  );
  const stages = await api.list(incident.source);
  requireEvidence(
    stages.some((row) => row.uid === held.id),
    "The held stage is absent from its source inventory.",
  );
  const terminalStages = [];
  for (const row of stages) {
    if (row.uid === held.id) continue;
    const stage = await api.detail(row.uid);
    const mode = ownedMode(stage, incident);
    requireEvidence(
      ["READY", "ERROR", "CANCELED"].includes(stage.readyState) &&
        (!mode ||
          (mode === "paused" &&
            ["ERROR", "CANCELED"].includes(stage.readyState))),
      "The original source has another viable cutover stage or a pending deployment.",
    );
    if (mode) terminalStages.push(stage);
  }
  if (terminalStages.length) await verifyUnservedStages(api, terminalStages);
  await verifyWaf(api, incident.wafRevision, incident.wafPolicy);
}

export async function inspectRestoredState(verifyHosting, inspectDb) {
  await verifyHosting();
  const db = await inspectDb();
  requireEvidence(
    db.state === "clean-740" && db.releaseId === incident.releaseId,
    "The current catalog, ledger or enrollment guard differs from clean 740.",
  );
  await verifyHosting();
  return db;
}

export async function main(env = process.env) {
  const config = {
    source: env.GITHUB_SHA,
    run: env.GITHUB_RUN_ID,
    actor: env.GITHUB_ACTOR,
    githubToken: env.GH_TOKEN,
    cwd: process.cwd(),
  };
  requireEvidence(
    env.GITHUB_ACTIONS === "true" &&
      env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
      env.GITHUB_REPOSITORY === repo &&
      env.GITHUB_REPOSITORY_ID === String(productionRunTarget.repositoryId) &&
      env.GITHUB_REF === "refs/heads/main" &&
      env.GITHUB_RUN_ATTEMPT === "1" &&
      /^[a-f0-9]{40}$/u.test(config.source) &&
      /^[1-9][0-9]*$/u.test(config.run) &&
      /^[a-zA-Z0-9-]+$/u.test(config.actor) &&
      env.CONFIRMATION === `inspect-dec6-rollback:${config.source}`,
    "Reconciliation requires an exact first-attempt protected main dispatch.",
  );
  verifyProductionCheckout(config);
  const github = productionRunReader(config);
  const authority = () =>
    verifyProductionRunAuthority(config, github, Date.now(), proofWorkflow);
  const approval = await authority();
  requireEvidence(
    (await successfulProofs(github)).length === 0,
    "A terminal reconciliation already exists.",
  );
  const git = (...args) =>
    execFileSync("git", ["--no-replace-objects", ...args], {
      cwd: config.cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("merge-base", "--is-ancestor", incident.source, config.source);
  git("merge-base", "--is-ancestor", incident.accepted, incident.source);
  requireEvidence(
    git("rev-parse", `${incident.source}^{tree}`) ===
      git("rev-parse", `${incident.accepted}^{tree}`),
    "The failed Production source differs from its accepted Development tree.",
  );
  await verifyOrganizationRehearsal(github, { ...incident, cwd: config.cwd });
  const environment = await github("/environments/production");
  const historical = [];
  for (const id of [...incident.failed, incident.plan])
    historical.push(await verifyHistory(id, environment, github));
  const api = vercelProvider(env, fetch);
  const connection = await resolveMaintenanceConnection(
    productionMaintenanceConfig(env),
  );
  const original = join(env.RUNNER_TEMP, "dec6-release-source");
  verifyProductionCheckout({ source: incident.source, cwd: original });
  const { runOrganizationCutoverDb } = await import(
    pathToFileURL(
      join(original, "scripts/production/organization-cutover-db.mjs"),
    ).href
  );
  const db = await inspectRestoredState(
    () => verifyRollbackHosting(api),
    () =>
      runOrganizationCutoverDb("inspect", {
        cwd: original,
        databaseUrl: connection.databaseUrl,
        releaseId: incident.releaseId,
      }),
  );
  const finalApproval = await authority();
  requireEvidence(
    isDeepStrictEqual(finalApproval, approval),
    "Reconciliation approval changed during inspection.",
  );
  const receipt = {
    reconciliation: config.run,
    verifierSource: config.source,
    ...approval,
    ...incident,
    historical,
    project: root.project,
    team: root.team,
    databaseProject: productionRef,
    databaseState: db.state,
    predecessorSource: root.predecessorSha,
  };
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `### Verified December 6 rollback\n\n\`\`\`json\n${JSON.stringify(receipt, null, 2)}\n\`\`\`\n`,
    );
  return receipt;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    console.log(JSON.stringify(await main()));
  } catch (error) {
    console.error(safeFailureMessage(error));
    process.exitCode = 1;
  }
}
