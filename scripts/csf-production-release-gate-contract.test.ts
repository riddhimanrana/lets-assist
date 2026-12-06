import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const repositoryRoot = join(import.meta.dir, "..");
const ciWorkflow = readFileSync(
  join(repositoryRoot, ".github/workflows/ci.yml"),
  "utf8",
);
const deploymentWorkflow = readFileSync(
  join(repositoryRoot, ".github/workflows/deploy-schema.yml"),
  "utf8",
);
const hostedDevelopmentWorkflow = readFileSync(
  join(
    repositoryRoot,
    ".github/workflows/csf-hosted-development-acceptance.yml",
  ),
  "utf8",
);
const platformHostedWorkflow = readFileSync(
  join(repositoryRoot, ".github/workflows/platform-hosted-development.yml"),
  "utf8",
);
const productionRecoveryWorkflow = readFileSync(
  join(repositoryRoot, ".github/workflows/production-release-recovery.yml"),
  "utf8",
);
const productionCutoverRunbook = readFileSync(
  join(repositoryRoot, "docs/development/production-cutover-runbook.md"),
  "utf8",
);
const nextConfig = readFileSync(join(repositoryRoot, "next.config.ts"), "utf8");
const statusRoute = readFileSync(
  join(repositoryRoot, "app/api/status/route.ts"),
  "utf8",
);
const productionProjectVerifier = readFileSync(
  join(repositoryRoot, "scripts/production/verify-vercel-project.sh"),
  "utf8",
);
const productionAliasVerifier = readFileSync(
  join(repositoryRoot, "scripts/production/verify-vercel-alias.sh"),
  "utf8",
);
const vercelAliasOperationVerifier = readFileSync(
  join(repositoryRoot, "scripts/production/verify-vercel-alias-operation.sh"),
  "utf8",
);
const applicationWriteBlock = readFileSync(
  join(repositoryRoot, "scripts/production/set-application-write-block.sh"),
  "utf8",
);
const applicationWriteBlockTransport = readFileSync(
  join(repositoryRoot, "scripts/production/set-application-write-block.mjs"),
  "utf8",
);
const postgrestWriteBlockVerifier = readFileSync(
  join(repositoryRoot, "scripts/production/verify-postgrest-write-block.sh"),
  "utf8",
);
const productionQuiescenceVerifier = readFileSync(
  join(repositoryRoot, "scripts/production/verify-cutover-quiescence.sql"),
  "utf8",
);
const csfTargetSchemaVerifier = readFileSync(
  join(repositoryRoot, "scripts/production/verify-csf-target-schema.sql"),
  "utf8",
);
const maintenanceOutputConfig = readFileSync(
  join(repositoryRoot, "scripts/production/maintenance-output/config.json"),
  "utf8",
);

function jobBlock(source: string, name: string) {
  const marker = `\n  ${name}:\n`;
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`${name} job is missing`);
  const body = source.slice(start + marker.length);
  const nextJob = /^ {2}[A-Za-z][A-Za-z0-9_-]*:\s*$/mu.exec(body);
  return nextJob ? body.slice(0, nextJob.index) : body;
}

function occurrenceIndex(source: string, marker: string, occurrence: number) {
  let fromIndex = 0;
  let index = -1;
  for (let count = 0; count < occurrence; count += 1) {
    index = source.indexOf(marker, fromIndex);
    if (index === -1) return -1;
    fromIndex = index + marker.length;
  }
  return index;
}

function stepBlock(source: string, name: string) {
  const marker = `\n      - name: ${name}\n`;
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`${name} step is missing`);
  const body = source.slice(start + marker.length);
  const nextStep = /^ {6}- (?:name:|uses:)/mu.exec(body);
  return nextStep ? body.slice(0, nextStep.index) : body;
}

function stepTimeout(source: string, name: string) {
  const match = /^\s*timeout-minutes:\s*(\d+)\s*$/mu.exec(
    stepBlock(source, name),
  );
  if (!match) throw new Error(`${name} step has no timeout`);
  return Number(match[1]);
}

describe("CSF Production release preflight", () => {
  test("pins release workflow actions to reviewed commits", () => {
    const pins = {
      "actions/checkout": "8e8c483db84b4bee98b60c0593521ed34d9990e8 # v6.0.1",
      "oven-sh/setup-bun": "0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0",
      "supabase/setup-cli": "3c2f5e2ae34c34e428e8e206e2c4d21fa2d20fbf # v2.1.1",
    } as const;
    const workflows = [
      {
        source: ciWorkflow,
        // Six jobs check out code, each with root and private checkouts.
        // Database, browser and the opt-in layout audit own isolated stacks.
        counts: {
          "actions/checkout": 12,
          "oven-sh/setup-bun": 6,
          "supabase/setup-cli": 3,
        },
      },
      {
        source: deploymentWorkflow,
        counts: {
          "actions/checkout": 6,
          "oven-sh/setup-bun": 2,
          "supabase/setup-cli": 1,
        },
      },
      {
        source: hostedDevelopmentWorkflow,
        counts: {
          "actions/checkout": 3,
          "oven-sh/setup-bun": 1,
          "supabase/setup-cli": 0,
        },
      },
      {
        source: platformHostedWorkflow,
        counts: {
          "actions/checkout": 2,
          "oven-sh/setup-bun": 1,
          "supabase/setup-cli": 0,
        },
      },
      {
        source: readFileSync(
          join(repositoryRoot, ".github/workflows/reconcile-dec6-rollback.yml"),
          "utf8",
        ),
        counts: {
          "actions/checkout": 1,
          "oven-sh/setup-bun": 0,
          "supabase/setup-cli": 0,
        },
      },
      {
        source: productionRecoveryWorkflow,
        counts: {
          "actions/checkout": 1,
          "oven-sh/setup-bun": 1,
          "supabase/setup-cli": 1,
        },
      },
    ];

    for (const workflow of workflows) {
      for (const action of Object.keys(pins) as Array<keyof typeof pins>) {
        const references = workflow.source
          .split("\n")
          .filter((line) => line.includes(`uses: ${action}@`));
        expect(references).toHaveLength(workflow.counts[action]);
        for (const reference of references) {
          expect(reference.trim().replace(/^- /u, "")).toBe(
            `uses: ${action}@${pins[action]}`,
          );
        }
      }
    }

    expect(deploymentWorkflow).toContain(
      `uses: supabase/setup-cli@${pins["supabase/setup-cli"]}`,
    );
    expect(hostedDevelopmentWorkflow).toContain(
      `uses: actions/checkout@${pins["actions/checkout"]}`,
    );
    expect(hostedDevelopmentWorkflow).toContain(
      `uses: oven-sh/setup-bun@${pins["oven-sh/setup-bun"]}`,
    );
    expect(deploymentWorkflow).toContain(
      "uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2",
    );
    expect(productionRecoveryWorkflow).toContain(
      "uses: actions/download-artifact@634f93cb2916e3fdff6788551b99b062d0335ce0 # v5.0.0",
    );
  });

  test("the confirmed Production workflow verifies successful full CI evidence", () => {
    const preflight = jobBlock(deploymentWorkflow, "platform-release-gates");

    expect(ciWorkflow).toContain("  workflow_call:");
    expect(preflight).toContain(
      "scripts/production/schema-release-ci-evidence.mjs",
    );
    expect(preflight).not.toContain("uses: ./.github/workflows/ci.yml");
    expect(deploymentWorkflow).not.toContain("test-local-reset");
    expect(ciWorkflow).toContain(
      'supabase db advisors --local --output-format json --fail-on warn --workdir "${CSF_ISOLATED_WORK_DIR}"',
    );
  });

  test("deployment requires the reusable gate and retains action-time confirmation", () => {
    const deployment = jobBlock(deploymentWorkflow, "deploy-to-production");

    expect(deployment).toContain("hosted-development-acceptance,");
    expect(deployment).toContain("production-recovery-gate,");
    expect(deployment).toContain("github.ref == 'refs/heads/main'");
    expect(deployment).toContain(
      "inputs.production_confirmation == 'deploy-production:fotdmeakexgrkronxlof'",
    );
    expect(deployment).toContain("environment: production");
    expect(deployment).toContain("scripts/production/verify-vercel-project.sh");
    expect(deployment).toContain("scripts/production/verify-vercel-alias.sh");
  });

  test("refuses Production cutover while Rolling Releases are configured or active", () => {
    expect(productionProjectVerifier).toContain(
      "/rolling-release/config?teamId=${VERCEL_TEAM_ID}",
    );
    expect(productionProjectVerifier).toContain(
      "/rolling-release?teamId=${VERCEL_TEAM_ID}",
    );
    expect(productionProjectVerifier).toContain('has("rollingRelease")');
    expect(productionProjectVerifier).toContain(".rollingRelease == null");
    expect(productionProjectVerifier).toContain(
      '.rollingRelease.state == "ABORTED"',
    );
    expect(productionProjectVerifier).toContain(
      '.rollingRelease.state == "COMPLETE"',
    );
    expect(productionProjectVerifier).toContain(
      "Vercel Rolling Releases must be disabled",
    );
    expect(productionProjectVerifier).toContain(
      "An active Vercel Rolling Release blocks",
    );
    expect(productionProjectVerifier).toContain(
      ".autoExposeSystemEnvs == true",
    );
  });

  test("builds once and keeps Production write-blocked through final alias proof", () => {
    const deployment = jobBlock(deploymentWorkflow, "deploy-to-production");
    const prebuild = deployment.indexOf(
      "node scripts/production/app-release-stage.mjs create",
    );
    const maintenanceDeploy = occurrenceIndex(
      deployment,
      "vercel@59.3.0 deploy \\",
      1,
    );
    const enableWriteBlock = deployment.indexOf(
      "Reassert Production application write block",
    );
    const maintenancePromote = occurrenceIndex(
      deployment,
      "vercel@59.3.0 promote",
      1,
    );
    const maintenanceAliasVerification = occurrenceIndex(
      deployment,
      "scripts/production/verify-vercel-alias.sh",
      1,
    );
    const schemaPush = deployment.indexOf(
      "node scripts/production/points-first-rollout.mjs apply",
    );
    const schemaParity = deployment.indexOf(
      "verify-supabase-migration-parity.mjs",
    );
    const postPushFullPreflight = deployment.indexOf(
      "scripts/production/maintenance-preflight.mjs target",
    );
    const stagedDeploy = deployment.indexOf(
      "node scripts/production/app-release-stage.mjs wait",
    );
    const stagedIdentity = deployment.indexOf(
      "bash scripts/production/vercel-curl.sh '/api/status?deep=0'",
    );
    const recoveryManifest = deployment.indexOf(
      "production-release-recovery.json",
    );
    const smoke = deployment.indexOf(
      "bash scripts/production/vercel-curl.sh '/api/status?deep=1'",
    );
    const promote = occurrenceIndex(deployment, "vercel@59.3.0 promote", 2);
    const promotionFence = deployment.indexOf(
      "Verify application promotion reached a terminal state",
    );
    const aliasVerification = occurrenceIndex(
      deployment,
      "scripts/production/verify-vercel-alias.sh",
      2,
    );
    const publicReleasePostcondition = deployment.indexOf(
      "Verify public Production release postcondition",
    );
    const disableWriteBlock = deployment.indexOf(
      "set-application-write-block.sh disable",
    );

    for (const index of [
      prebuild,
      maintenanceDeploy,
      enableWriteBlock,
      maintenancePromote,
      maintenanceAliasVerification,
      schemaPush,
      schemaParity,
      postPushFullPreflight,
      stagedDeploy,
      stagedIdentity,
      recoveryManifest,
      smoke,
      promote,
      promotionFence,
      aliasVerification,
      publicReleasePostcondition,
      disableWriteBlock,
    ]) {
      expect(index).toBeGreaterThanOrEqual(0);
    }
    expect(prebuild).toBeLessThan(maintenanceDeploy);
    expect(stagedDeploy).toBeLessThan(maintenanceDeploy);
    expect(stagedDeploy).toBeLessThan(stagedIdentity);
    expect(
      stepBlock(deployment, "Retain staged build identity before waiting"),
    ).toContain("include-hidden-files: true");
    expect(stagedIdentity).toBeLessThan(recoveryManifest);
    expect(recoveryManifest).toBeLessThan(enableWriteBlock);
    expect(enableWriteBlock).toBeLessThan(maintenancePromote);
    expect(maintenancePromote).toBeLessThan(maintenanceAliasVerification);
    expect(maintenanceAliasVerification).toBeLessThan(schemaPush);
    expect(schemaPush).toBeLessThan(schemaParity);
    expect(schemaParity).toBeLessThan(postPushFullPreflight);
    expect(postPushFullPreflight).toBeLessThan(smoke);
    expect(smoke).toBeLessThan(promote);
    expect(promote).toBeLessThan(promotionFence);
    expect(promotionFence).toBeLessThan(aliasVerification);
    expect(aliasVerification).toBeLessThan(publicReleasePostcondition);
    expect(publicReleasePostcondition).toBeLessThan(disableWriteBlock);
    expect(
      deployment.match(/app-release-stage\.mjs create/gu) ?? [],
    ).toHaveLength(1);
    expect(deployment).toContain("timeout-minutes: 120");
    expect(deployment).not.toContain("vercel@59.3.0 build --prod");
    expect(deployment).toContain("--prebuilt");
    expect(deployment).toContain("--skip-domain");
    expect(deployment).toContain("--timeout=10m");
    expect(deployment).toContain("RELEASE_SHA: ${{ github.sha }}");
    expect(deployment).toContain(
      "STAGED_DEPLOYMENT_ID: ${{ steps.deploy-application.outputs.deployment_id }}",
    );
    expect(nextConfig).toContain("LETS_ASSIST_BUILD_SHA: requestedBuildSha");
    expect(nextConfig).toContain("/^[0-9a-f]{40}$/u.test(requestedBuildSha)");
    expect(
      statusRoute.indexOf("process.env.LETS_ASSIST_BUILD_SHA"),
    ).toBeLessThan(statusRoute.indexOf("process.env.VERCEL_GIT_COMMIT_SHA"));
    expect(deployment).toContain("--connect-timeout 10");
    expect(deployment).toContain("--max-time 30");
    expect(deployment).toContain(
      "VERCEL_AUTOMATION_BYPASS_SECRET: ${{ secrets.VERCEL_AUTOMATION_BYPASS_SECRET }}",
    );
    expect(deployment).toContain(
      '--protection-bypass="${VERCEL_AUTOMATION_BYPASS_SECRET}"',
    );
    expect(deployment).toContain('promote_exit="$?"');
    expect(deployment).toContain(
      "the exact alias postcondition will determine the release result",
    );
    expect(deployment).toContain('.name == "environment"');
    expect(deployment).toContain('.name == "database"');
    expect(deployment).toContain('.name == "tables-deep"');
    expect(deployment).toContain('.name == "workers"');
    expect(deployment).toContain(".details.csfWorkbookRefresh == false");
    expect(deployment).toContain(".details.csfImportCommit == false");
    expect(deployment).toContain(".details.csfCommunications == false");
    expect(deployment).toContain(".details.csfScheduledPostPublisher == false");
    expect(deployment).toContain("EXPECTED_CSF_WORKER_STAGE: disabled");
    expect(deployment).toContain("Cache-Control: no-cache");
    expect(deployment).toContain(
      "scripts/production/verify-csf-worker-posture.mjs",
    );
    expect(deployment).toContain('jq -e --arg sha "${GITHUB_SHA}"');
    expect(deployment).toContain(".version == $sha");
    expect(deployment).toContain(
      "scripts/production/verify-postgrest-write-block.sh",
    );
    expect(deployment).toContain("always() &&");
    expect(deployment).toContain(
      "steps.write_block_recovery.outputs.armed == 'true' &&",
    );
    expect(deployment).toContain(
      "steps.disable_write_block.outcome != 'success'",
    );
    const recovery = deployment.slice(
      deployment.indexOf(
        "Retain Production write block after incomplete release",
      ),
    );
    expect(recovery).toContain("set-application-write-block.sh enable");
    expect(recovery).toContain("set -uo pipefail");
    expect(recovery).toContain(
      "timeout 45s bash scripts/production/set-application-write-block.sh enable",
    );
    expect(recovery).toContain(
      "timeout 25s bash scripts/production/verify-postgrest-write-block.sh",
    );
    expect(recovery).not.toContain("vercel@59.3.0 promote");
    expect(recovery).not.toContain("vercel@59.3.0 rollback");
    expect(recovery).not.toContain("verify-vercel-alias-operation.sh");
    expect(recovery).not.toContain("verify-vercel-alias.sh");
    expect(recovery).toContain("postcondition_failures=0");
    expect(recovery).toContain(
      "postcondition_failures=$((postcondition_failures + 1))",
    );
    expect(recovery).toContain('if [[ "${postcondition_failures}" -ne 0 ]]');
    const recoveryWriteAttempt = recovery.indexOf(
      "set-application-write-block.sh enable",
    );
    const recoveryWriteProof = recovery.indexOf(
      "scripts/production/verify-postgrest-write-block.sh",
    );
    expect(recoveryWriteAttempt).toBeLessThan(recoveryWriteProof);
  });

  test("durably reconciles a cancelled release from an exact recovery manifest", () => {
    const classifier = jobBlock(productionRecoveryWorkflow, "classify-source");
    const recovery = jobBlock(
      productionRecoveryWorkflow,
      "reconcile-production",
    );
    const guard = recovery.indexOf("set-application-write-block.sh enable");
    const guardProof = recovery.indexOf("verify-postgrest-write-block.sh");
    const providerProof = recovery.indexOf("verify-vercel-project.sh");
    const restore = recovery.indexOf(
      "Restore and prove exact Production maintenance deployment",
    );

    expect(productionRecoveryWorkflow).toContain("workflow_run:");
    expect(productionRecoveryWorkflow).toContain(
      'workflows: ["Deploy Production Release"]',
    );
    expect(productionRecoveryWorkflow).toContain("types: [completed]");
    expect(productionRecoveryWorkflow).toContain(
      "group: production-schema-deployment",
    );
    expect(deploymentWorkflow).toContain("queue: max");
    expect(productionRecoveryWorkflow).toContain("queue: max");
    expect(recovery).toContain("environment: production");
    expect(recovery).toContain("timeout-minutes: 60");
    for (const identity of [
      "github.event.workflow_run.conclusion != 'success'",
      "github.event.workflow_run.event == 'workflow_dispatch'",
      "github.event.workflow_run.head_branch == 'main'",
      "github.event.workflow_run.head_repository.full_name == github.repository",
      "github.event.workflow_run.repository.full_name == github.repository",
      '.name == "Deploy Production Release"',
      '.path == ".github/workflows/deploy-schema.yml"',
      ".head_sha == $sha",
      '.status == "completed"',
    ]) {
      expect(productionRecoveryWorkflow).toContain(identity);
    }
    expect(classifier).toContain(
      "production-release-recovery-${SOURCE_RUN_ID}-${SOURCE_RUN_ATTEMPT}",
    );
    expect(classifier).toContain(
      "actions/runs/${SOURCE_RUN_ID}/attempts/${SOURCE_RUN_ATTEMPT}",
    );
    expect(classifier).toContain("(.run_attempt | tostring) == $run_attempt");
    expect(
      productionRecoveryWorkflow.match(
        /production-release-recovery\/\$\{SOURCE_RUN_ID\}\/\$\{SOURCE_RUN_ATTEMPT\}/gu,
      ) ?? [],
    ).toHaveLength(3);
    expect(recovery).toContain(
      "${{ runner.temp }}/production-release-recovery",
    );
    expect(recovery).toContain("run-id: ${{ github.event.workflow_run.id }}");
    expect(recovery).toContain("ref: ${{ github.sha }}");
    expect(recovery).not.toContain(
      "ref: ${{ github.event.workflow_run.head_sha }}",
    );
    expect(recovery).toContain(
      'test "$(git rev-parse HEAD)" = "${RECOVERY_WORKFLOW_SHA}"',
    );
    expect(recovery).toContain("persist-credentials: false");
    expect(classifier).toContain('write_block_conclusion}" == "skipped"');
    expect(classifier).toContain(
      '.name == "Reassert Production application write block"',
    );
    expect(classifier).not.toContain(
      '.name == "Block Production application writes"',
    );
    expect(classifier).toContain('write_open_conclusion}" == "success"');
    expect(classifier).toContain(
      "stopped before the Production write block, so recovery is not required",
    );
    expect(classifier.indexOf("source_jobs=")).toBeLessThan(
      classifier.indexOf("artifact_count="),
    );
    expect(classifier).toContain(
      "An armed or uncertain Production release requires one unexpired recovery manifest",
    );
    expect(recovery).toContain("needs: classify-source");
    expect(recovery).toContain(
      "if: needs.classify-source.outputs.required == 'true'",
    );
    expect(recovery).toContain(".meta[$metadata_key]");
    expect(recovery).toContain('metadata_key="productionReleaseSha"');
    expect(recovery).toContain('metadata_key="productionMaintenanceForSha"');
    expect(guard).toBeGreaterThanOrEqual(0);
    expect(guardProof).toBeGreaterThan(guard);
    expect(providerProof).toBeGreaterThan(guardProof);
    expect(restore).toBeGreaterThan(providerProof);

    const restoreStep = stepBlock(
      productionRecoveryWorkflow,
      "Restore and prove exact Production maintenance deployment",
    );
    const exactAppFence = restoreStep.indexOf(
      'wait_for_exact_operation promote "${APPLICATION_DEPLOYMENT_ID}"',
    );
    const rollback = restoreStep.indexOf(
      "request_maintenance_operation rollback",
      exactAppFence,
    );
    expect(exactAppFence).toBeGreaterThanOrEqual(0);
    expect(rollback).toBeGreaterThan(exactAppFence);
    expect(restoreStep).toContain(
      'APPLICATION_PROMOTION_CONCLUSION}" != "skipped"',
    );
    expect(restoreStep).toContain(
      'wait_for_exact_operation "${current_operation}" "${MAINTENANCE_DEPLOYMENT_ID}"',
    );
    expect(restoreStep.indexOf("project_payload=")).toBeLessThan(
      restoreStep.indexOf("if maintenance_alias_is_current"),
    );
    expect(restoreStep).toContain(
      '"${current_deployment}" == "${MAINTENANCE_DEPLOYMENT_ID}"',
    );
    expect(restoreStep).toContain(
      '"${current_deployment}" == "${APPLICATION_DEPLOYMENT_ID}"',
    );
    expect(restoreStep).toContain('"${exact_operation_status}" == "succeeded"');
    const terminalAppSuccess = restoreStep.indexOf(
      'if [[ "${exact_operation_status}" == "succeeded" ]]',
      exactAppFence,
    );
    expect(terminalAppSuccess).toBeGreaterThan(exactAppFence);
    expect(
      restoreStep.indexOf(
        "request_maintenance_operation rollback",
        terminalAppSuccess,
      ),
    ).toBeGreaterThan(terminalAppSuccess);
    expect(restoreStep).toContain(
      "The source application promotion is not observable. Production remains write-blocked.",
    );
    expect(restoreStep).toContain(
      "The source maintenance promotion is not observable. Production remains write-blocked.",
    );
    expect(restoreStep).toContain("request_maintenance_operation promote");
    expect(restoreStep).toContain('operation_exit="$?"');
    expect(restoreStep).toContain(
      "the exact alias operation and maintenance postcondition will determine recovery",
    );
    expect(restoreStep.indexOf('operation_exit="$?"')).toBeLessThan(
      restoreStep.indexOf(
        'wait_for_exact_operation "${operation}" "${MAINTENANCE_DEPLOYMENT_ID}"',
      ),
    );
    expect(restoreStep).toContain(
      'VERCEL_ALIAS_OPERATION_TIMEOUT_SECONDS: "600"',
    );
    expect(restoreStep).toContain("timeout 660s");
    expect(restoreStep).toContain("timeout 190s");
    expect(restoreStep).toContain("verify-vercel-alias.sh");
    expect(recovery).not.toContain("set-application-write-block.sh disable");
    expect(recovery).not.toContain("Open Production application writes");
    expect(
      stepTimeout(
        productionRecoveryWorkflow,
        "Restore and prove exact Production maintenance deployment",
      ),
    ).toBe(31);
  });

  test("runs the accepted-catalog preflight before staging and again after maintenance alias proof", () => {
    const deployment = jobBlock(deploymentWorkflow, "deploy-to-production");
    const preflight = deployment.indexOf(
      "scripts/production/maintenance-preflight.mjs before",
    );
    const dryRun = deployment.indexOf(
      "node scripts/production/points-first-rollout.mjs plan",
    );
    const maintenanceDeploy = deployment.indexOf(
      "Stage static Production maintenance page",
    );
    const writeBlock = deployment.indexOf(
      "Reassert Production application write block",
    );
    const maintenanceAlias = deployment.indexOf(
      "Verify Production maintenance alias",
    );
    const finalPreflight = occurrenceIndex(
      deployment,
      "scripts/production/maintenance-preflight.mjs before",
      2,
    );
    const push = deployment.indexOf(
      "node scripts/production/points-first-rollout.mjs apply",
    );
    for (const index of [
      preflight,
      dryRun,
      maintenanceDeploy,
      writeBlock,
      maintenanceAlias,
      finalPreflight,
      push,
    ])
      expect(index).toBeGreaterThanOrEqual(0);
    expect(preflight).toBeLessThan(dryRun);
    expect(dryRun).toBeLessThan(maintenanceDeploy);
    expect(maintenanceDeploy).toBeLessThan(writeBlock);
    expect(writeBlock).toBeLessThan(maintenanceAlias);
    expect(maintenanceAlias).toBeLessThan(finalPreflight);
    expect(finalPreflight).toBeLessThan(push);
    expect(deployment).toContain(
      "PRODUCTION_READONLY_URL: ${{ secrets.PRODUCTION_READONLY_URL }}",
    );
    expect(deployment).toContain(
      "EXPECTED_SUPABASE_PROJECT_REF: ${{ secrets.SUPABASE_PROJECT_ID }}",
    );
    expect(deployment).not.toContain(
      "scripts/production-cutover-preflight.sql",
    );
    expect(deployment).not.toContain(
      "--file scripts/production/verify-csf-target-schema.sql",
    );
  });

  test("checks the CSF target schema without reading member data", () => {
    for (const relation of [
      "csf_class_workbooks",
      "csf_class_workbook_refresh_jobs",
      "csf_import_approval_batches",
      "csf_import_commit_queue",
      "csf_import_approval_batch_items",
      "csf_import_row_batches",
      "csf_import_row_batch_outcomes",
    ]) {
      expect(csfTargetSchemaVerifier).toContain(relation);
    }
    for (const signature of [
      "csf_queue_class_workbook_preparation",
      "csf_claim_class_workbook_refresh_job",
      "csf_queue_import_preview_batch",
      "csf_claim_import_commit_queue",
      "csf_finish_import_commit_queue",
      "csf_commit_import_row_batch",
      "csf_sheet_source_settings_schema",
      "csf_assert_sheet_source_settings",
      "csf_enforce_sheet_source_mapping_version",
    ]) {
      expect(csfTargetSchemaVerifier).toContain(signature);
    }
    expect(csfTargetSchemaVerifier).toContain(
      "This single statement reads catalog metadata only",
    );
    expect(csfTargetSchemaVerifier).toContain("relrowsecurity");
    expect(csfTargetSchemaVerifier).toContain("has_table_privilege");
    expect(csfTargetSchemaVerifier).toContain("has_function_privilege");
    expect(csfTargetSchemaVerifier).toContain(
      "csf_sheet_sources_cohort_organization_fkey",
    );
    expect(csfTargetSchemaVerifier).toContain(
      "csf_import_approval_batches_normalize_status",
    );
    expect(csfTargetSchemaVerifier).toContain(
      "csf_import_approval_batches_audit",
    );
    expect(csfTargetSchemaVerifier).toContain(
      "csf_sheet_sources_mapping_version_before_update",
    );
    expect(csfTargetSchemaVerifier).toContain('"headersignature": "string"');
    expect(csfTargetSchemaVerifier).toContain(
      "v_requested_version is distinct from v_old_version + 1",
    );
    expect(csfTargetSchemaVerifier).toContain("queue_lock_order_posture");
    const normalizedTargetVerifier = csfTargetSchemaVerifier
      .toLowerCase()
      .replace(/\s+/gu, " ");
    const canonicalPreviewOrder =
      "select pg_catalog.array_agg(preview_id order by preview_id) into v_requested_preview_ids from pg_catalog.unnest(p_preview_job_ids) as preview_id;";
    const canonicalPreviewOrderIndex = normalizedTargetVerifier.indexOf(
      canonicalPreviewOrder,
    );
    const canonicalPreviewQueueIndex = normalizedTargetVerifier.indexOf(
      "return plugin_data.csf_queue_import_preview_batch_unserialized( p_organization_id, p_actor_user_id, v_requested_preview_ids, p_request_id );",
    );
    expect(canonicalPreviewOrderIndex).toBeGreaterThanOrEqual(0);
    expect(canonicalPreviewQueueIndex).toBeGreaterThan(
      canonicalPreviewOrderIndex,
    );
    expect(csfTargetSchemaVerifier).toContain(
      "foreach v_preview_id in array p_preview_job_ids loop",
    );
    expect(csfTargetSchemaVerifier).toContain(
      "return plugin_data.csf_queue_import_preview_batch_unserialized( p_organization_id, p_actor_user_id, v_requested_preview_ids, p_request_id );",
    );
    expect(csfTargetSchemaVerifier).toContain(
      "csf_import_approval_items_org_queue_idx",
    );
    expect(csfTargetSchemaVerifier).toContain(
      "ARRAY['organization_id', 'queue_id']::text[]",
    );
    expect(csfTargetSchemaVerifier).toContain("(queue_id IS NOT NULL)");
    expect(csfTargetSchemaVerifier).toContain("csf_register_class_workbook");
    expect(csfTargetSchemaVerifier).toContain("AS csf_target_schema_verified");
    expect(csfTargetSchemaVerifier).not.toMatch(/^\s*\\/mu);
    expect(csfTargetSchemaVerifier).not.toMatch(/\bFROM\s+plugin_data\./iu);
  });

  test("rechecks the full target and disabled CSF worker posture before promotion", () => {
    const deployment = jobBlock(deploymentWorkflow, "deploy-to-production");
    const schemaPush = deployment.indexOf(
      "node scripts/production/points-first-rollout.mjs apply",
    );
    const fullPreflight = deployment.indexOf(
      "scripts/production/maintenance-preflight.mjs target",
    );
    const smoke = deployment.indexOf("Smoke the staged Production application");
    const workerGate = occurrenceIndex(
      deployment,
      ".details.csfWorkbookRefresh == false",
      2,
    );
    const promotion = occurrenceIndex(deployment, "vercel@59.3.0 promote", 2);
    const writesOpen = deployment.indexOf(
      "set-application-write-block.sh disable",
    );

    expect(
      deployment.match(/maintenance-preflight\.mjs before/gu) ?? [],
    ).toHaveLength(2);
    expect(schemaPush).toBeGreaterThanOrEqual(0);
    expect(fullPreflight).toBeGreaterThan(schemaPush);
    expect(smoke).toBeGreaterThan(fullPreflight);
    expect(workerGate).toBeGreaterThan(smoke);
    expect(workerGate).toBeLessThan(promotion);
    expect(workerGate).toBeLessThan(writesOpen);
    expect(
      deployment.match(/\.details\.csfWorkbookRefresh == false/gu) ?? [],
    ).toHaveLength(2);
    expect(
      deployment.match(/\.details\.csfPublicationNotifications == false/gu) ??
        [],
    ).toHaveLength(2);
    expect(deployment).toContain(
      'EXPECTED_CSF_PUBLICATION_NOTIFICATIONS_ENABLED: "false"',
    );
    const normalizedStatusRoute = statusRoute.replace(/\s+/gu, " ");
    expect(normalizedStatusRoute).toContain(
      "csfWorkbookRefresh: csf.workers.workbook_refresh",
    );
    expect(normalizedStatusRoute).toContain(
      "csfImportCommit: csf.workers.import_commit",
    );
    expect(normalizedStatusRoute).toContain(
      "csfCommunications: csf.workers.communications",
    );
    expect(normalizedStatusRoute).toContain(
      "csfScheduledPostPublisher: csf.workers.scheduled_post_publisher",
    );
  });

  test("requires a final recovery receipt and proves writer quiescence before maintenance", () => {
    const deployment = jobBlock(deploymentWorkflow, "deploy-to-production");
    const receiptCheck = deployment.indexOf(
      "Require Production quiescence receipts",
    );
    const build = deployment.indexOf(
      "node scripts/production/app-release-stage.mjs create",
    );
    const stagedIdentity = deployment.indexOf(
      "Prove staged Production application identity",
    );
    const quiescence = deployment.indexOf(
      "Verify Production quiescence receipt and database posture",
    );
    const arm = deployment.indexOf("Arm Production maintenance recovery");
    const maintenancePromotion = occurrenceIndex(
      deployment,
      "vercel@59.3.0 promote",
      1,
    );
    const schemaPush = deployment.indexOf(
      "node scripts/production/points-first-rollout.mjs apply",
    );

    expect(deploymentWorkflow).toContain("external_writers_confirmation:");
    expect(deploymentWorkflow).toContain(
      "application_writes_blocked_confirmation:",
    );
    expect(deploymentWorkflow).toContain("recovery_capture_sha256:");
    expect(deploymentWorkflow).toContain("recovery_capture_confirmation:");
    expect(deploymentWorkflow).toContain(
      "after encrypted-artifact, database-restore, and storage checks pass",
    );
    expect(receiptCheck).toBeGreaterThanOrEqual(0);
    expect(receiptCheck).toBeLessThan(build);
    expect(stagedIdentity).toBeGreaterThanOrEqual(0);
    expect(quiescence).toBeGreaterThan(stagedIdentity);
    expect(quiescence).toBeLessThan(arm);
    expect(quiescence).toBeLessThan(maintenancePromotion);
    expect(quiescence).toBeLessThan(schemaPush);

    const receiptStep = stepBlock(
      deployment,
      "Require Production quiescence receipts",
    );
    expect(receiptStep).toContain(
      'expected_writer_receipt="external-writers-stopped:${GITHUB_SHA}"',
    );
    expect(receiptStep).toContain(
      'expected_write_block_receipt="application-writes-blocked:${GITHUB_SHA}"',
    );
    expect(receiptStep).toContain(
      '[[ "${RECOVERY_CAPTURE_SHA256}" =~ ^[0-9a-f]{64}$ ]]',
    );
    expect(receiptStep).toContain(
      'expected_capture_receipt="recovery-capture-verified:${GITHUB_SHA}:${RECOVERY_CAPTURE_SHA256}"',
    );
    expect(receiptStep).toContain(
      '"${RECOVERY_CAPTURE_CONFIRMATION}" != "${expected_capture_receipt}"',
    );
    expect(receiptStep.indexOf("RECOVERY_CAPTURE_SHA256}")).toBeLessThan(
      receiptStep.indexOf("expected_capture_receipt="),
    );

    const quiescenceStep = stepBlock(
      deployment,
      "Verify Production quiescence receipt and database posture",
    );
    expect(quiescenceStep).toContain(
      "scripts/production/maintenance-preflight.mjs quiescence",
    );
    expect(quiescenceStep).toContain(
      "PRODUCTION_BOOTSTRAP_DATABASE_URL: ${{ secrets.PRODUCTION_BOOTSTRAP_DATABASE_URL }}",
    );
    expect(quiescenceStep).not.toContain("psql");
    expect(deployment).toContain(
      "applicationWritesBlockedConfirmation: $application_writes_blocked_confirmation",
    );
    expect(deployment).toContain(
      "externalWritersConfirmation: $external_writers_confirmation",
    );
    expect(deployment).toContain(
      "recoveryCaptureSha256: $recovery_capture_sha256",
    );
    expect(deployment).toContain(
      "recoveryCaptureConfirmation: $recovery_capture_confirmation",
    );
    expect(deployment).toContain(
      '.recoveryCaptureConfirmation == ("recovery-capture-verified:" + .sha + ":" + .recoveryCaptureSha256)',
    );
    expect(productionRecoveryWorkflow).toContain(
      '.applicationWritesBlockedConfirmation == ("application-writes-blocked:" + $sha)',
    );
    expect(productionRecoveryWorkflow).toContain(
      '.externalWritersConfirmation == ("external-writers-stopped:" + $sha)',
    );
    expect(productionRecoveryWorkflow).toContain(
      '.recoveryCaptureSha256 | test("^[0-9a-f]{64}$")',
    );

    expect(productionQuiescenceVerifier).toContain(
      "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;",
    );
    expect(productionQuiescenceVerifier).toContain(
      "SET LOCAL statement_timeout = '20s';",
    );
    expect(productionQuiescenceVerifier).toContain("FROM cron.job");
    expect(productionQuiescenceVerifier).toContain("FROM cron.job_run_details");
    expect(productionQuiescenceVerifier).toContain(
      "'pgrst.app_settings.maintenance_write_block=on' = ANY",
    );
    expect(productionQuiescenceVerifier).toContain(
      "SELECT 1 / 0 AS quiescence_check_failed;",
    );
    expect(productionQuiescenceVerifier).not.toContain("SELECT *");
    expect(productionCutoverRunbook).toContain("including Vercel Cron Jobs");
    expect(productionCutoverRunbook).toContain(
      "scripts/production/set-application-write-block.sh enable",
    );
    expect(productionCutoverRunbook).toContain(
      "scripts/production/verify-postgrest-write-block.sh",
    );
    expect(productionCutoverRunbook).toContain(
      "application-writes-blocked:<exact main SHA>",
    );
    expect(productionCutoverRunbook).toContain(
      "recovery-capture-verified:<exact main SHA>:<CAPTURE.manifest SHA-256>",
    );
  });

  test("the maintenance cutover blocks fresh PostgREST writes without another build", () => {
    const maintenanceConfig = JSON.parse(maintenanceOutputConfig) as {
      version: number;
      crons: unknown[];
      routes: Array<{
        src?: string;
        dest?: string;
        status?: number;
        headers?: Record<string, string>;
      }>;
    };
    expect(maintenanceConfig).toMatchObject({
      version: 3,
      crons: [],
    });
    expect(maintenanceConfig.routes[0]).toMatchObject({
      src: "^/api(?:/.*)?$",
      dest: "/maintenance-api.json",
      status: 503,
      headers: {
        "Retry-After": "300",
        "Cache-Control": "no-store, max-age=0",
      },
    });
    expect(maintenanceConfig.routes.at(-1)).toMatchObject({
      dest: "/maintenance.html",
      status: 503,
      headers: {
        "Retry-After": "300",
        "Cache-Control": "no-store, max-age=0",
      },
    });
    expect(applicationWriteBlock).toContain(
      'set-application-write-block.mjs" "${mode}"',
    );
    expect(applicationWriteBlock).not.toContain("supabase db query");
    expect(applicationWriteBlockTransport).toContain(
      '} from "./request-write-fence.mjs";',
    );
    expect(applicationWriteBlockTransport).toContain(
      '} from "./linked-bootstrap-transport.mjs";',
    );
    expect(applicationWriteBlockTransport).toContain(
      'applicationRequestWriteFlagSql(mode === "enable")',
    );
    expect(applicationWriteBlockTransport).toContain(
      "settlePreexistingRequestTransactionsSql",
    );
    expect(applicationWriteBlockTransport).toContain(
      "return executeLinkedBootstrapQuery(",
    );
    expect(applicationWriteBlock).not.toContain("pg_terminate_backend");
    expect(applicationWriteBlock.match(/timeout 60s/gu) ?? []).toHaveLength(1);
    expect(applicationWriteBlock).toContain(
      "Fresh API verification is required.",
    );
    expect(deploymentWorkflow).toContain(
      "set-application-write-block.sh barrier",
    );
    expect(
      deploymentWorkflow.indexOf(
        "run: bash scripts/production/verify-postgrest-write-block.sh",
      ),
    ).toBeLessThan(
      deploymentWorkflow.indexOf(
        "run: bash scripts/production/set-application-write-block.sh barrier",
      ),
    );
    expect(postgrestWriteBlockVerifier).toContain(
      "id.eq.00000000-0000-0000-0000-000000000000,id.neq.00000000-0000-0000-0000-000000000000",
    );
    expect(postgrestWriteBlockVerifier).toContain('.code == "25006"');
    expect(postgrestWriteBlockVerifier).toContain("--connect-timeout 10");
    expect(postgrestWriteBlockVerifier).toContain("--max-time 20");
  });

  test("checkout does not leave a competing Git credential on the release job", () => {
    const deployment = jobBlock(deploymentWorkflow, "deploy-to-production");

    expect(deployment).toContain("persist-credentials: false");
  });

  test("binds the Production project and final alias to reviewed coordinates", () => {
    expect(productionProjectVerifier).toContain('.link.type == "github"');
    expect(productionProjectVerifier).toContain(".link.repoId");
    expect(productionProjectVerifier).toContain(
      '.link.productionBranch == "main"',
    );
    expect(productionProjectVerifier).toContain(".accountId == $team");
    expect(productionProjectVerifier).toContain("--connect-timeout 10");
    expect(productionProjectVerifier).toContain("--max-time 20");
    expect(productionAliasVerifier).toContain(
      'production_alias="lets-assist.com"',
    );
    expect(productionAliasVerifier).toContain(
      'resolved_deployment_id}" == "${PRODUCTION_DEPLOYMENT_ID}',
    );
    expect(productionAliasVerifier).toContain('.readyState == "READY"');
    expect(productionAliasVerifier).toContain('.target == "production"');
    expect(productionAliasVerifier).toContain(
      'verification_timeout_seconds="${VERCEL_ALIAS_VERIFY_TIMEOUT_SECONDS:-180}"',
    );
    expect(productionAliasVerifier).toContain(
      "verification_deadline=$((SECONDS + verification_timeout_seconds))",
    );
    expect(productionAliasVerifier).toContain(
      'connect_timeout_seconds="${VERCEL_ALIAS_CONNECT_TIMEOUT_SECONDS:-10}"',
    );
    expect(productionAliasVerifier).toContain(
      'http_timeout_seconds="${VERCEL_ALIAS_HTTP_TIMEOUT_SECONDS:-20}"',
    );
    expect(vercelAliasOperationVerifier).toContain(".lastAliasRequest.type");
    expect(vercelAliasOperationVerifier).toContain(
      ".lastAliasRequest.toDeploymentId",
    );
    expect(vercelAliasOperationVerifier).toContain(
      ".lastAliasRequest.jobStatus",
    );
    expect(vercelAliasOperationVerifier).toContain(
      "succeeded | failed | skipped",
    );
    expect(vercelAliasOperationVerifier).toContain("pending | in-progress");
  });

  test("Production requires the exact hosted Development tree and successful status", () => {
    const acceptance = jobBlock(
      deploymentWorkflow,
      "hosted-development-acceptance",
    );

    expect(deploymentWorkflow).toContain("hosted_development_sha:");
    expect(deploymentWorkflow).toContain("actions: read");
    expect(acceptance).toContain("git merge-base --is-ancestor");
    expect(acceptance).toContain(
      "schema-release-ci-evidence.mjs --source-only",
    );
    expect(acceptance).toContain(
      "schema-release-ci-evidence.mjs --source-only",
    );
    expect(acceptance).toContain(
      'select(.context == "platform-hosted-development-functional")',
    );
    expect(acceptance).toContain("gh api --paginate");
    expect(acceptance).toContain("jq -s");
    expect(acceptance).toContain(
      "commits/${ACCEPTED_SHA}/statuses?per_page=100",
    );
    expect(acceptance).toContain("sort_by(.id) | last // {}");
    expect(acceptance).toContain('status_state}" != "success"');
    expect(acceptance).toContain(".creator.login // empty");
    expect(acceptance).toContain('status_creator}" != "github-actions[bot]"');
    expect(acceptance).toContain(
      'expected_run_prefix="https://github.com/${GITHUB_REPOSITORY}/actions/runs/"',
    );
    expect(acceptance).toContain("actions/runs/${run_id}");
    expect(acceptance).toContain(
      '.path == ".github/workflows/platform-hosted-development.yml"',
    );
    expect(acceptance).toContain(".head_sha == $sha");
    expect(acceptance).toContain('.head_branch == "development"');
    expect(acceptance).toContain(".repository.full_name == $repository");
    expect(acceptance).toContain(".head_repository.full_name == $repository");
    expect(acceptance).toContain('.status == "completed"');
    expect(acceptance).toContain('.conclusion == "success"');
  });

  test("the reusable preflight requires platform units, host contracts, build, database and browser gates", () => {
    // Each gate runs in its own job. The two checks release verification reads
    // (full-quality and db-replay-validation) need every one of those jobs and
    // fail unless each succeeded, so the preflight still requires all of them.
    const full =
      "(github.event_name != 'pull_request' && github.event_name != 'merge_group') || (github.event.pull_request.base.ref == 'main' && github.event.pull_request.draft == false)";
    const quality = jobBlock(ciWorkflow, "quality");
    const replay = jobBlock(ciWorkflow, "db-replay-validation");

    expect(jobBlock(ciWorkflow, "unit")).toContain(
      `- name: Platform and host plugin tests\n        if: ${full}\n        run: bun run test --platform-only --shard=`,
    );
    expect(jobBlock(ciWorkflow, "build")).toContain("run: bun run build");
    expect(jobBlock(ciWorkflow, "static")).toContain(
      "- name: Check private application contracts\n        run: bun run plugin:apps:contract\n",
    );
    expect(quality).toContain("'pr-quality' || 'full-quality'");
    expect(quality).toContain("      - static\n      - unit\n      - build\n");
    for (const result of ["STATIC_RESULT", "UNIT_RESULT", "BUILD_RESULT"]) {
      expect(quality).toContain(`[[ "\${${result}}" == "success" ]]`);
    }

    const database = jobBlock(ciWorkflow, "database");
    expect(database).toContain(
      "node scripts/ci/database-shards.mjs ${{ matrix.shard }} 2",
    );
    expect(database).toContain("bun run db:test:hours-concurrency");
    expect(jobBlock(ciWorkflow, "browser")).toContain(
      "run: bun run test:e2e:platform",
    );
    expect(replay).toContain("    name: db-replay-validation\n");
    expect(replay).toContain("      - database\n      - browser\n");
    for (const result of ["DATABASE_CHECKS_RESULT", "BROWSER_RESULT"]) {
      expect(replay).toContain(`[[ "\${${result}}" == "success" ]]`);
    }
  });
});
