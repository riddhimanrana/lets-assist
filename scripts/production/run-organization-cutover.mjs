import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import {
  ReleaseCheckError,
  safeFailureMessage,
} from "./app-release-checks.mjs";
import {
  verifyProductionCheckout,
  productionRunReader,
} from "./production-run-authority.mjs";
import { verifyPointsFirstAuthority } from "./points-first-rollout.mjs";
import { productionTransportConfig } from "./linked-bootstrap-transport.mjs";
import {
  resolveMaintenanceConnection,
  executeReadOnlyQuery,
} from "./maintenance-preflight.mjs";
import { verifyManagedBackup } from "./recovery-receipt.mjs";
import { verifySchemaReleaseCi } from "./schema-release-ci-evidence.mjs";
import { runOrganizationCutoverDb } from "./organization-cutover-db.mjs";
import {
  organizationReleaseConfig,
  verifyOrganizationRehearsal,
  runOrganizationRelease,
  enrollmentDrainQuery,
  verifyEnrollmentDrain,
} from "./organization-cutover-release.mjs";

export async function main(env = process.env, args = process.argv.slice(2)) {
  if (args.length && (args.length !== 1 || args[0] !== "--inspect"))
    throw new ReleaseCheckError("Unknown organization release option.");
  const config = {
    ...organizationReleaseConfig(env),
    cwd: process.cwd(),
    githubToken: env.GH_TOKEN,
  };
  if (args[0] === "--inspect") config.mode = "plan";
  const github = productionRunReader(config);
  const verifyAuthority = async () => {
    verifyProductionCheckout(config);
    await verifyPointsFirstAuthority(config, github);
  };
  await verifyAuthority();
  const connection = await resolveMaintenanceConnection(
    productionTransportConfig(env),
  );
  const database = (operation) =>
    runOrganizationCutoverDb(operation, {
      cwd: config.cwd,
      databaseUrl: connection.databaseUrl,
      releaseId: config.releaseId,
    });
  const { createOrganizationHosting } =
    await import("./organization-cutover-vercel.mjs");
  const hosting = createOrganizationHosting(config, env, {
    verifyDbOpen: () => database("inspect"),
    verifyRoutingFreeze: verifyAuthority,
  });
  return runOrganizationRelease(config, {
    verifyAuthority,
    verifyDevelopment: async () => {
      const tree = (revision) =>
        execFileSync("git", ["rev-parse", `${revision}^{tree}`], {
          encoding: "utf8",
        }).trim();
      if (tree(config.source) !== tree(config.accepted))
        throw new ReleaseCheckError(
          "The Production and rehearsed Development trees differ.",
        );
      await verifySchemaReleaseCi({
        release: config.source,
        accepted: config.accepted,
        repository: env.GITHUB_REPOSITORY,
        token: config.githubToken,
      });
      await verifyOrganizationRehearsal(github, config);
    },
    verifyBackup: () =>
      verifyManagedBackup({
        insertedAt: config.recovery.insertedAt,
        token: env.SUPABASE_ACCESS_TOKEN,
      }),
    database,
    hosting,
    verifyDrain: () =>
      verifyEnrollmentDrain(
        executeReadOnlyQuery(connection.databaseUrl, enrollmentDrainQuery),
      ),
    waitForLegacyInvocations: async (retirement) => {
      const seconds = retirement.maxInvocationSeconds;
      if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 1800)
        throw new ReleaseCheckError(
          "The retired deployments' invocation bound could not be verified.",
        );
      // Start after this run observed retirement. The second observation also
      // checks that the provider rule and retired client inventory did not drift.
      await sleep(seconds * 1000);
    },
    record: (phase, counts) => {
      const message = JSON.stringify({
        releaseId: config.releaseId,
        phase,
        ...counts,
      });
      console.log(message);
      if (env.GITHUB_STEP_SUMMARY)
        appendFileSync(env.GITHUB_STEP_SUMMARY, `- \`${message}\`\n`);
    },
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(safeFailureMessage(error));
    if (error instanceof ReleaseCheckError && error.observedState)
      console.error(`Observed database state: ${error.observedState}`);
    process.exitCode = 1;
  });
}
