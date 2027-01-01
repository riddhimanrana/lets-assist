import {
  release748Head,
  release748Receipt,
  release749Head,
  release749Receipt,
  release750Head,
  release750Receipt,
  release751Head,
  release751Receipt,
} from "./reviewed-forward-releases.mjs";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { applicationRequestWritesOpenQuery } from "./request-write-fence.mjs";
import {
  classifierFile,
  classifierReceipt,
} from "./hours-classifier-catalog.mjs";
import { acceptedCatalogQuery } from "./app-release-catalog.mjs";
import { verifyLocalValidationEnvelope } from "./local-validation-evidence.mjs";

export const productionRef = "fotdmeakexgrkronxlof";
const hostedPlatformStatus = "platform-hosted-development-functional";
const shaPattern = /^[0-9a-f]{40}$/u;
export class ReleaseCheckError extends Error {}

export function safeFailureMessage(error) {
  return error instanceof ReleaseCheckError
    ? error.message
    : "App-only verification failed. No provider payload or credential was logged.";
}

export function requireSha(value) {
  if (!shaPattern.test(value ?? ""))
    throw new ReleaseCheckError("Invalid release SHA.");
  return value;
}

export async function readJson(url, options, fetcher = fetch) {
  let response;
  try {
    response = await fetcher(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ReleaseCheckError("Release verification transport failed.");
  }
  if (!response.ok) {
    throw new ReleaseCheckError(
      `Release verification refused: HTTP ${response.status}.`,
    );
  }
  try {
    return await response.json();
  } catch {
    throw new ReleaseCheckError("Release verification returned invalid JSON.");
  }
}

export function verifyAcceptance(status, run, sha, repository) {
  if (
    status?.context !== hostedPlatformStatus ||
    status?.state !== "success" ||
    status?.creator?.login !== "github-actions[bot]" ||
    status?.target_url !==
      `https://github.com/${repository}/actions/runs/${run?.id}` ||
    run?.path !== ".github/workflows/platform-hosted-development.yml" ||
    run?.head_sha !== sha ||
    run?.head_branch !== "development" ||
    run?.repository?.full_name !== repository ||
    run?.head_repository?.full_name !== repository ||
    run?.status !== "completed" ||
    run?.conclusion !== "success" ||
    !["push", "workflow_dispatch"].includes(run?.event)
  )
    throw new ReleaseCheckError(
      "The application has no trusted hosted platform acceptance.",
    );
}

export function verifyQualityRuns(runs) {
  for (const name of ["full-quality", "db-replay-validation"]) {
    const matches = runs
      .filter((run) => run.name === name && run.app?.slug === "github-actions")
      .sort((a, b) => b.id - a.id);
    if (
      matches[0]?.status !== "completed" ||
      matches[0]?.conclusion !== "success"
    ) {
      throw new ReleaseCheckError(
        `Required application check is not successful: ${name}.`,
      );
    }
  }
}

export function selectQualityChecks(runs, repository) {
  const prefix = `https://github.com/${repository}/actions/runs/`;
  const runId = (check) =>
    check?.details_url?.startsWith(prefix)
      ? check.details_url.slice(prefix.length).match(/^(\d+)\/job\/\d+$/u)?.[1]
      : undefined;
  const qualityChecks = runs.filter(
    (check) =>
      check.name === "full-quality" && check.app?.slug === "github-actions",
  );
  if (!qualityChecks.length || qualityChecks.some((check) => !runId(check)))
    throw new ReleaseCheckError(
      "Required CI check has no trusted workflow run.",
    );
  const selectedRunId = qualityChecks
    .map(runId)
    .sort((a, b) =>
      BigInt(a) > BigInt(b) ? -1 : BigInt(a) < BigInt(b) ? 1 : 0,
    )[0];
  if (!selectedRunId)
    throw new ReleaseCheckError(
      "Required CI check has no trusted workflow run.",
    );
  // PRs intentionally skip the database job. Pair checks within the latest full
  // run, retaining its newest attempts and failures instead of using a PR skip.
  const selected = runs.filter(
    (check) =>
      ["full-quality", "db-replay-validation"].includes(check.name) &&
      check.app?.slug === "github-actions" &&
      runId(check) === selectedRunId,
  );
  if (!selected.some((check) => check.name === "db-replay-validation"))
    throw new ReleaseCheckError(
      "Full quality and database checks must belong to the same run.",
    );
  verifyQualityRuns(selected);
  return selected;
}

export async function verifyFullCi(request, sha, repository, releaseSha) {
  const checks = await request(`commits/${sha}/check-runs?per_page=100`);
  if (checks.total_count > 100)
    throw new ReleaseCheckError(
      "Application checks exceed the bounded inventory.",
    );
  const selectedChecks = selectQualityChecks(
    checks.check_runs ?? [],
    repository,
  );
  const prefix = `https://github.com/${repository}/actions/runs/`;
  const runIds = new Set();
  for (const name of ["full-quality", "db-replay-validation"]) {
    const check = selectedChecks
      .filter(
        (item) => item.name === name && item.app?.slug === "github-actions",
      )
      .sort((a, b) => b.id - a.id)[0];
    const match = check.details_url?.startsWith(prefix)
      ? check.details_url.slice(prefix.length).match(/^(\d+)\/job\/\d+$/u)
      : null;
    if (!match)
      throw new ReleaseCheckError(
        "Required CI check has no trusted workflow run.",
      );
    runIds.add(match[1]);
  }
  if (runIds.size !== 1)
    throw new ReleaseCheckError(
      "Full quality and database checks must belong to the same run.",
    );
  const [runId] = runIds;
  const run = await request(`actions/runs/${runId}`);
  if (
    run.path !== ".github/workflows/ci.yml" ||
    run.head_sha !== sha ||
    run.repository?.full_name !== repository ||
    run.head_repository?.full_name !== repository ||
    run.status !== "completed" ||
    run.conclusion !== "success"
  ) {
    throw new ReleaseCheckError(
      "Required CI run does not verify the accepted application.",
    );
  }
  if (["workflow_dispatch", "workflow_call"].includes(run.event)) return runId;
  const repoId = run.repository?.id;
  if (
    run.event !== "pull_request" ||
    !Number.isSafeInteger(repoId) ||
    run.head_repository?.id !== repoId ||
    run.head_branch !== "development"
  )
    throw new ReleaseCheckError(
      "Required CI run does not verify the accepted application.",
    );

  // Run associations change when a PR closes or its branch is reused. The
  // merged PR on the release commit retains the accepted head and both repos.
  const pulls = releaseSha
    ? await request(`commits/${requireSha(releaseSha)}/pulls?per_page=100`)
    : run.pull_requests;
  if (
    !Array.isArray(pulls) ||
    !pulls.some(
      (pr) =>
        pr.base?.ref === "main" &&
        pr.base?.repo?.id === repoId &&
        pr.head?.ref === "development" &&
        pr.head?.sha === sha &&
        pr.head?.repo?.id === repoId &&
        (!releaseSha ||
          (pr.state === "closed" &&
            !!pr.merged_at &&
            pr.merge_commit_sha === releaseSha)),
    )
  )
    throw new ReleaseCheckError(
      "Required CI run has no matching release pull request.",
    );
  return runId;
}

export function performanceWaiver(
  { confirmation, reason, actor, runId },
  releaseSha,
  acceptedSha,
) {
  if (!confirmation && !reason) return null;
  if (
    confirmation !== `waive-csf-performance:${releaseSha}:${acceptedSha}` ||
    typeof reason !== "string" ||
    reason.trim().length < 20 ||
    reason.length > 1000 ||
    !/^[a-zA-Z0-9_-]+$/.test(actor ?? "") ||
    !/^[0-9]+$/.test(runId ?? "")
  )
    throw new ReleaseCheckError(
      "Performance waiver needs exact release and Development SHAs, an audit reason, and workflow identity.",
    );
  return {
    scope: "hosted-performance-only",
    releaseSha,
    acceptedSha,
    reason: reason.trim(),
    actor,
    runId,
    hostedAcceptance: "waived, not passed",
  };
}

export function localValidationOverride(
  { confirmation, reason, actor, runId, evidence },
  releaseSha,
  acceptedSha,
) {
  if (!confirmation && !reason && !evidence) return null;
  if (
    confirmation !==
      `deploy-with-local-validation:${releaseSha}:${acceptedSha}` ||
    typeof reason !== "string" ||
    reason.trim().length < 20 ||
    reason.length > 1000 ||
    !/^[a-zA-Z0-9_-]+$/.test(actor ?? "") ||
    !/^[0-9]+$/.test(runId ?? "") ||
    typeof evidence !== "string" ||
    !evidence
  )
    throw new ReleaseCheckError(
      "Local validation override needs exact release and Development SHAs, an audit reason, workflow identity, and a current evidence envelope.",
    );
  return {
    scope: "hosted-acceptance-and-remote-ci-only",
    releaseSha,
    acceptedSha,
    reason: reason.trim(),
    actor,
    runId,
    hostedAcceptance: "waived, not passed",
    remoteQuality: "waived, not passed",
    remoteDatabaseReplay: "waived, not passed",
    localValidation: "operator-attested; exact evidence required",
  };
}

export function releaseAcceptanceWaiver(
  { confirmation, reason, actor, runId },
  releaseSha,
  acceptedSha,
) {
  if (
    confirmation !== `waive-release-acceptance:${releaseSha}:${acceptedSha}` ||
    typeof reason !== "string" ||
    reason.trim().length < 20 ||
    reason.length > 1000 ||
    !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/u.test(actor ?? "") ||
    !/^[1-9][0-9]*$/u.test(runId ?? "")
  )
    throw new ReleaseCheckError(
      "Release acceptance waiver needs exact release and Development SHAs, an audit reason, and workflow identity.",
    );
  return {
    scope: "remote-ci-and-hosted-acceptance-only",
    releaseSha,
    acceptedSha,
    reason: reason.trim(),
    actor,
    runId,
    hostedAcceptance: "waived, not passed",
    remoteCi: "waived, not passed",
  };
}

export async function verifySource(
  {
    releaseSha,
    acceptedSha,
    repository,
    token,
    cwd,
    waiver = {},
    localValidation = {},
  },
  fetcher = fetch,
) {
  requireSha(releaseSha);
  requireSha(acceptedSha);
  const waivedAcceptance =
    typeof waiver.confirmation === "string" &&
    waiver.confirmation.startsWith("waive-release-acceptance:")
      ? releaseAcceptanceWaiver(waiver, releaseSha, acceptedSha)
      : null;
  const waivedPerformance = waivedAcceptance
    ? null
    : performanceWaiver(waiver, releaseSha, acceptedSha);
  const localOverride = localValidationOverride(
    localValidation,
    releaseSha,
    acceptedSha,
  );
  if ((waivedPerformance || waivedAcceptance) && localOverride)
    throw new ReleaseCheckError("Choose one release waiver mode.");
  if (!/^[\w.-]+\/[\w.-]+$/u.test(repository ?? "") || !token) {
    throw new ReleaseCheckError(
      "Missing trusted repository verification context.",
    );
  }
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  if (git("rev-parse", "HEAD") !== releaseSha)
    throw new ReleaseCheckError("Checkout SHA differs from release.");
  if (git("status", "--porcelain", "--untracked-files=normal"))
    throw new ReleaseCheckError("Application checkout is not clean.");
  git("merge-base", "--is-ancestor", releaseSha, "origin/main");
  git("merge-base", "--is-ancestor", acceptedSha, releaseSha);
  git("merge-base", "--is-ancestor", acceptedSha, "origin/development");
  if (
    git("rev-parse", `${releaseSha}^{tree}`) !==
    git("rev-parse", `${acceptedSha}^{tree}`)
  ) {
    throw new ReleaseCheckError(
      "Application tree differs from hosted acceptance.",
    );
  }
  const request = (path) =>
    readJson(
      `https://api.github.com/repos/${repository}/${path}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
        },
      },
      fetcher,
    );
  if (waivedAcceptance) {
    const permission = await request(
      `collaborators/${waivedAcceptance.actor}/permission`,
    );
    if (!["admin", "maintain", "write"].includes(permission?.permission))
      throw new ReleaseCheckError(
        "Release acceptance waiver requires repository write permission.",
      );
  } else if (localOverride) {
    try {
      const privateEntry = git("ls-tree", releaseSha, "lib/plugins/private");
      const privateMatch =
        /^160000 commit ([a-f0-9]{40})\tlib\/plugins\/private$/u.exec(
          privateEntry,
        );
      if (!privateMatch)
        throw new Error("Candidate private gitlink is missing.");
      localOverride.evidence = verifyLocalValidationEnvelope(
        localValidation.evidence,
        {
          releaseSha,
          acceptedSha,
          repository,
          gitTree: git("rev-parse", `${releaseSha}^{tree}`),
          privateGitlink: privateMatch[1],
          actor: localOverride.actor,
        },
      );
      localOverride.localValidation = localOverride.evidence.assurance;
    } catch {
      throw new ReleaseCheckError(
        "Local validation evidence is missing, invalid, expired, or differs from this candidate and its sanitized reports.",
      );
    }
    const permission = await request(
      `collaborators/${localOverride.actor}/permission`,
    );
    if (!["admin", "maintain", "write"].includes(permission?.permission))
      throw new ReleaseCheckError(
        "Local validation override requires repository write permission.",
      );
    if (Date.parse(localOverride.evidence.expiresAt) <= Date.now())
      throw new ReleaseCheckError(
        "Local validation evidence expired during permission verification.",
      );
  } else {
    const prefix = `https://github.com/${repository}/actions/runs/`;
    {
      // The combined-status projection omits creator. Individual statuses retain
      // the author required by verifyAcceptance; do not relax that identity check.
      const statusPayload = await request(
        `commits/${acceptedSha}/statuses?per_page=100`,
      );
      if (!Array.isArray(statusPayload))
        throw new ReleaseCheckError(
          "Hosted acceptance status inventory is invalid.",
        );
      const status = statusPayload
        .filter((item) => item.context === hostedPlatformStatus)
        .sort((a, b) => b.id - a.id)[0];
      const runId = status?.target_url?.startsWith(prefix)
        ? status.target_url.slice(prefix.length)
        : "";
      if (!/^[0-9]+$/u.test(runId))
        throw new ReleaseCheckError("Hosted acceptance has no trusted run.");
      verifyAcceptance(
        status,
        await request(`actions/runs/${runId}`),
        acceptedSha,
        repository,
      );
    }
    await verifyFullCi(request, acceptedSha, repository, releaseSha);
  }
  return {
    releaseSha,
    acceptedSha,
    tree: git("rev-parse", "HEAD^{tree}"),
    hostedAcceptance: waivedAcceptance
      ? "waived, not passed"
      : localOverride
        ? "local-validation-override"
        : "functional",
    hostedPerformance: "not required; not attested",
    performanceWaiver: waivedPerformance,
    releaseAcceptanceWaiver: waivedAcceptance,
    localValidationOverride: localOverride,
  };
}

export function expectedVersions(cwd) {
  const versions = readdirSync(resolve(cwd, "supabase/migrations"))
    .filter((name) => /^\d{14}_.+\.sql$/u.test(name))
    .map((name) => name.slice(0, 14))
    .sort();
  if (!versions.length || new Set(versions).size !== versions.length) {
    throw new ReleaseCheckError("Invalid repository migration inventory.");
  }
  return versions;
}

export function verifyLedger(rows, expected) {
  const actual = rows?.map((row) => row.version);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new ReleaseCheckError(
      "Production migration sequence differs from the accepted application.",
    );
  }
}

export async function verifySchema(
  { projectRef, token, cwd },
  fetcher = fetch,
) {
  if (projectRef !== productionRef || !token)
    throw new ReleaseCheckError("Invalid Production database binding.");
  const query = (sql, ownerCatalog = false) =>
    readJson(
      `https://api.supabase.com/v1/projects/${projectRef}/database/query${ownerCatalog ? "" : "/read-only"}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        // Catalog deparsing depends on search_path. Match the clean manifest
        // inside a PostgreSQL read-only transaction on the authorized connection.
        body: JSON.stringify(
          ownerCatalog
            ? {
                query: `BEGIN READ ONLY;\nSET LOCAL search_path TO public, extensions;\n${sql};\nCOMMIT;`,
              }
            : { query: sql, read_only: true },
        ),
      },
      fetcher,
    );
  const versions = expectedVersions(cwd);
  verifyLedger(
    await query(
      "SELECT version::text FROM supabase_migrations.schema_migrations ORDER BY version;",
    ),
    versions,
  );
  const result = await query(
    acceptedCatalogQuery(
      readFileSync(
        resolve(cwd, "scripts/production/verify-csf-target-schema.sql"),
        "utf8",
      ),
      versions,
    ),
    true,
  );
  if (result?.length !== 1 || result[0].csf_target_schema_verified !== 1) {
    throw new ReleaseCheckError("Production CSF catalog verification failed.");
  }
  const preference = await query(`SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc AS p
    WHERE p.oid = pg_catalog.to_regprocedure('public.set_csf_staff_view_mode(uuid,text)')
      AND p.prosecdef AND p.proowner = 'postgres'::regrole
      AND p.prorettype = 'void'::regtype
      AND p.proconfig @> ARRAY['search_path=pg_catalog, public, plugin_data, pg_temp', 'row_security=off']
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND p.prosrc LIKE '%auth.uid()%'
      AND p.prosrc LIKE '%membership.user_id = v_actor_user_id%'
  ) AS valid;`);
  if (preference?.length !== 1 || preference[0].valid !== true)
    throw new ReleaseCheckError(
      "Production staff preference RPC is incompatible.",
    );
  // Later online releases keep the classifier's reviewed ledger receipt.
  if (versions.includes(classifierFile.slice(0, 14))) {
    const receipt = await query(`SELECT ${classifierReceipt} AS valid;`, true);
    if (receipt?.length !== 1 || receipt[0].valid !== true)
      throw new ReleaseCheckError(
        "The reviewed Production classifier migration receipt is missing.",
      );
  }
  for (const [head, proof, release] of [
    [release748Head, release748Receipt, 748],
    [release749Head, release749Receipt, 749],
    [release750Head, release750Receipt, 750],
    [release751Head, release751Receipt, 751],
  ]) {
    if (!versions.includes(head)) continue;
    const receipt = await query(`SELECT ${proof} AS valid;`, true);
    if (receipt?.length !== 1 || receipt[0].valid !== true)
      throw new ReleaseCheckError(
        `A reviewed Production release ${release} migration receipt is missing.`,
      );
  }
  const writePosture = await query(applicationRequestWritesOpenQuery);
  if (writePosture?.length !== 1 || writePosture[0].valid !== true)
    throw new ReleaseCheckError(
      "Production has an unresolved application write block.",
    );
  return {
    migrations: versions.length,
    head: versions.at(-1),
    catalog: "verified",
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const mode = process.argv[2];
    let receipt;
    if (mode === "source")
      receipt = await verifySource({
        releaseSha: process.env.RELEASE_SHA,
        acceptedSha: process.env.ACCEPTED_SHA,
        repository: process.env.GITHUB_REPOSITORY,
        token: process.env.GH_TOKEN,
        cwd: process.cwd(),
        localValidation: {
          confirmation: process.env.LOCAL_VALIDATION_CONFIRMATION,
          reason: process.env.LOCAL_VALIDATION_REASON,
          evidence: process.env.LOCAL_VALIDATION_EVIDENCE,
          actor: process.env.GITHUB_ACTOR,
          runId: process.env.GITHUB_RUN_ID,
        },
        waiver: {
          confirmation: process.env.PERFORMANCE_WAIVER_CONFIRMATION,
          reason: process.env.PERFORMANCE_WAIVER_REASON,
          actor: process.env.GITHUB_ACTOR,
          runId: process.env.GITHUB_RUN_ID,
        },
      });
    else if (mode === "schema")
      receipt = await verifySchema({
        projectRef: process.env.SUPABASE_PROJECT_ID,
        token: process.env.SUPABASE_ACCESS_TOKEN,
        cwd: process.cwd(),
      });
    else throw new ReleaseCheckError("Unknown app-only verification mode.");
    console.log(JSON.stringify(receipt));
  } catch (error) {
    console.error(safeFailureMessage(error));
    process.exitCode = 1;
  }
}
