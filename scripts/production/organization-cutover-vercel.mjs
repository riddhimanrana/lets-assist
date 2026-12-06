import { ReleaseCheckError } from "./app-release-checks.mjs";
import { stagePayload } from "./app-release-stage.mjs";
import {
  check,
  deploymentId,
  generated,
  mapBatches,
  root,
  vercelProvider,
} from "./organization-cutover-vercel-provider.mjs";
import {
  digest,
  inventory,
  ownedMode,
  pending,
  preflightRoutes,
  verifyUnservedStages,
  verifyTeamPlan,
} from "./organization-cutover-vercel-inventory.mjs";
import {
  firewall,
  verifyFirewallReady,
} from "./organization-cutover-vercel-firewall.mjs";
import { listLegacyChildOrigins } from "./organization-cutover-child-origins.mjs";
import {
  isAnonymousSsoChallenge,
  verifyChildRetirement,
  verifyOrphanedPreviewHealth,
} from "./organization-cutover-host-health.mjs";

const sha = /^[a-f0-9]{40}$/u;
function kind(d, config) {
  if (d.id === config.previousDeployment) {
    check(
      d.gitSource?.sha === root.predecessorSha &&
        String(d.gitSource.repoId) === root.repo &&
        d.gitSource.type === "github",
      "Unexpected predecessor Git source.",
    );
    return "predecessor";
  }
  const mode = ownedMode(d, config);
  check(mode, "A competing deployment serves the public domain.");
  return mode === "paused" ? "held" : "open";
}

async function health(api, host, d, config, options, prior) {
  return verifyHealthResponse(
    await api.http(host, d.id, options),
    d,
    config,
    prior,
  );
}
function matchesReleaseHealth(body, d, config) {
  const role = kind(d, config);
  if (role === "predecessor") {
    // This pinned source returned only status, mode and an ISO timestamp.
    return (
      typeof body.timestamp === "string" &&
      Number.isFinite(Date.parse(body.timestamp)) &&
      Object.keys(body).every((k) =>
        ["status", "mode", "timestamp"].includes(k),
      )
    );
  }
  return (
    body.enrollmentMode === (role === "held" ? "paused" : "open") &&
    body.source === config.source &&
    body.deploymentId === d.id
  );
}
async function verifyHealthResponse(res, d, config, prior) {
  check(res.status === 200, "Root health check failed.");
  let body;
  try {
    body = await res.json();
  } catch {
    throw new ReleaseCheckError("Root health response is unreadable.");
  }
  check(
    body?.status === "ok" && body.mode === "default",
    "Root health endpoint is unhealthy.",
  );
  if (matchesReleaseHealth(body, d, config)) return true;
  if (prior && matchesReleaseHealth(body, prior, config)) return false;
  throw new ReleaseCheckError(
    "Health enrollment mode, source or deployment ID disagrees with Vercel.",
  );
}

function payload(config, mode) {
  const body = stagePayload({
    release: config.source,
    run: config.run,
    project: root.project,
    repository: root.repo,
  });
  body.env.ORGANIZATION_ENROLLMENT_MODE =
    body.build.env.ORGANIZATION_ENROLLMENT_MODE = mode;
  Object.assign(body.meta, {
    organizationCutoverRelease: config.releaseId,
    organizationCutoverMode: mode,
    organizationCutoverAccepted: config.accepted,
  });
  return body;
}

/**
 * Root Production transport for the reviewed 740 → 741 controller.
 * config: source and accepted Git SHAs, immutable releaseId (SHA-256),
 * previousDeployment, GitHub run, mode ('plan' or 'release').
 * env: pinned VERCEL_TEAM_ID, VERCEL_ROOT_PROJECT_ID, EXPECTED_GITHUB_REPOSITORY_ID,
 * VERCEL_TOKEN, VERCEL_AUTOMATION_BYPASS_SECRET (the sole root automation bypass).
 * The controller supplies verifyRoutingFreeze() to revalidate its protected
 * run, shared production-schema-deployment concurrency and external writer hold.
 * verifyDbOpen() must independently inspect this release's reopened-741 state.
 * No method stages an open build before that inspection. Always retain the
 * retire() proof across the full invocation drain and pass it to verifyRetired().
 * Recovery: the named, exact-host WAF rule can be removed separately by an
 * authorized operator only when restoring legacy admission is safe. The proof
 * identifies its rule ID/revision. Pro Functions may run for up to 1,800s
 * with extended duration. See https://vercel.com/docs/functions/limitations#max-duration.
 * The caller verifies durable work independently of that per-invocation bound. Routine releases leave the deny in place.
 */
export function createOrganizationHosting(
  config,
  env,
  {
    fetcher = fetch,
    pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    verifyRoutingFreeze,
    verifyDbOpen,
  } = {},
) {
  check(
    sha.test(config.source) &&
      sha.test(config.accepted) &&
      /^[0-9a-f]{64}$/u.test(config.releaseId) &&
      deploymentId(config.previousDeployment) &&
      /^[1-9][0-9]*$/u.test(config.run) &&
      ["plan", "release"].includes(config.mode),
    "Invalid organization release identity.",
  );
  const api = vercelProvider(env, fetcher, pause);
  async function authorize() {
    check(
      config.mode === "release" && typeof verifyRoutingFreeze === "function",
      "Protected release routing authority is required for writes.",
    );
    await verifyRoutingFreeze();
  }
  async function reopened() {
    check(
      typeof verifyDbOpen === "function",
      "Missing release-owned database inspection before staging open enrollment.",
    );
    const db = await verifyDbOpen();
    check(
      db?.state === "reopened-741" && db.releaseId === config.releaseId,
      "Fresh database inspection must prove this release reopened 741.",
    );
  }
  async function serving(prior) {
    await api.binding();
    const route = await api.publicRoutes();
    let ready = await health(api, root.apex, route.d, config, undefined, prior);
    if (route.wwwRedirect) await api.wwwRedirect(route.wwwCode);
    else
      ready =
        (await health(api, root.www, route.d, config, undefined, prior)) &&
        ready;
    return { ...route, ready };
  }
  async function current() {
    const { d } = await serving();
    return { kind: kind(d, config), id: d.id };
  }
  async function expectCurrent(expected) {
    const observed = await current();
    check(
      observed.id === expected.id && observed.kind === expected.kind,
      "Public alias changed since the expected predecessor was read.",
    );
    return observed;
  }

  async function findStage(mode) {
    // Deployment lists can omit custom metadata. For the exact source SHA,
    // use each owner-level deployment record before deciding a build is absent.
    const [all, candidates] = await Promise.all([
      api.list(),
      api.list(config.source),
    ]);
    const byId = new Map(
      await mapBatches(candidates, async (row) => [
        row.uid,
        await api.detail(row.uid),
      ]),
    );
    const rows = all.map((row) => ({
      ...row,
      meta: byId.get(row.uid)?.meta ?? row.meta,
    }));
    check(
      candidates.every((c) => all.some((d) => d.uid === c.uid)),
      "Source and project deployment inventories disagree.",
    );
    const matches = [];
    const failed = [];
    for (const row of rows) {
      if (row.meta?.organizationCutoverRelease === config.releaseId) {
        const d = byId.get(row.uid);
        check(
          d && d.target === "production" && d.autoAssignCustomDomains === false,
          "Existing stage differs from the immutable release request.",
        );
        const stageMode = ownedMode(d, config);
        check(
          stageMode && (mode !== "paused" || stageMode === "paused"),
          "An unexpected open build exists before the controlled database reopen.",
        );
        if (["CANCELED", "ERROR"].includes(d.readyState)) {
          check(
            d.readyState === row.readyState &&
              /^[1-9][0-9]*$/u.test(d.meta.appOnlyReleaseRun),
            "Conflicting terminal state or missing release attempt on a failed stage.",
          );
          check(
            stageMode !== mode || d.meta.appOnlyReleaseRun !== config.run,
            "This dispatch already created a failed stage. Use a fresh dispatch to reconcile.",
          );
          failed.push(d);
          continue;
        }
        if (stageMode === mode) {
          check(
            d.readyState === "READY" || pending.has(d.readyState),
            "Stage has an unsupported or uncertain provider state.",
          );
          matches.push(d);
          continue;
        }
      }
      check(
        ["READY", "ERROR", "CANCELED", "DELETED"].includes(row.readyState),
        "A competing nonterminal Production build is present.",
      );
    }
    check(
      matches.length <= 1,
      "Multiple viable builds claim this release and enrollment mode. Reconcile them.",
    );
    if (failed.length) {
      if (failed.some((d) => d.meta.organizationCutoverMode === "open"))
        await reopened();
      await verifyUnservedStages(api, failed);
    }
    if (!matches.length) return null;
    const [d] = matches;
    check(
      !all.some(
        (row) =>
          row.uid !== d.id &&
          row.readyState === "READY" &&
          row.createdAt > d.createdAt &&
          row.meta?.organizationCutoverRelease !== config.releaseId &&
          byId.get(row.uid)?.meta?.organizationCutoverRelease !==
            config.releaseId,
      ),
      "A competing READY deployment appeared after the release stage.",
    );
    return d;
  }
  // No automatic retry of any POST. A later authorized dispatch under the same
  // writer freeze discovers the stage by immutable release and mode, across runs.
  const attempted = new Set();
  async function stage(mode, expected) {
    let d = await findStage(mode);
    if (!d) {
      await authorize();
      await expectCurrent(expected);
      if (mode === "open") await reopened();
      await authorize();
      check(
        !attempted.has(mode),
        "Stage creation outcome is unknown; reconcile before retry.",
      );
      attempted.add(mode);
      try {
        await api.request(
          "/v13/deployments",
          {},
          { method: "POST", body: payload(config, mode) },
        );
      } catch {
        // Reconcile with release metadata even when Vercel's response was lost.
      }
      d = await findStage(mode);
      check(
        d,
        "No matching deployment is visible after the create attempt. Reconcile before retry.",
      );
    }
    for (let i = 0; i < 100; i++) {
      check(
        ownedMode(d, config) === mode &&
          d.target === "production" &&
          d.autoAssignCustomDomains === false,
        "Staged deployment identity changed while waiting.",
      );
      if (d.readyState === "READY") {
        const mapped = await api.get(`/v2/deployments/${d.id}/aliases`);
        check(
          Array.isArray(mapped.aliases) &&
            mapped.aliases.every(
              (a) =>
                !a.redirect &&
                !Object.keys(a.protectionBypass ?? {}).length &&
                generated(a.alias),
            ),
          "A stage received a custom alias before promotion.",
        );
        await health(api, d.url, d, config, { authenticated: true });
        return d;
      }
      check(
        pending.has(d.readyState),
        "The matching stage reached a terminal unsuccessful state.",
      );
      await pause(15_000);
      d = await api.detail(d.id);
    }
    throw new ReleaseCheckError(
      "The stage is pending. Reconcile the existing deployment.",
    );
  }

  const promotions = new Set();
  async function promote(mode, prior) {
    await authorize();
    if (mode === "open") await reopened();
    const target = await stage(mode, prior);
    const latest = await findStage(mode);
    check(
      latest?.id === target.id && latest.readyState === "READY",
      "The staged release changed before promotion.",
    );
    await authorize();
    if (mode === "open") {
      await reopened();
      await retirement(prior, lastProof, false);
    }
    const before = await serving();
    check(
      before.d.id === prior.id && kind(before.d, config) === prior.kind,
      "Competing alias assignment before promotion.",
    );
    const { project } = await api.binding();
    const last = project.lastAliasRequest;
    check(
      !(
        last?.type === "promote" &&
        last.fromDeploymentId === prior.id &&
        last.toDeploymentId === target.id
      ),
      "This promotion was already attempted. Reconcile its recorded result without replay.",
    );
    await authorize();
    check(
      !promotions.has(target.id),
      "Promotion outcome is unknown; reconcile before retry.",
    );
    promotions.add(target.id);
    try {
      await api.request(
        `/v10/projects/${root.project}/promote/${target.id}`,
        {},
        { method: "POST" },
      );
    } catch {
      // This operation has no conditional-write parameter. The caller holds
      // the routing freeze, and only this exact from/to pair may settle it.
    }
    for (let i = 0; i < 40; i++) {
      const { project } = await api.binding({ from: prior.id, to: target.id });
      const alias = await api.get(`/v4/aliases/${root.apex}`);
      check(
        alias.alias === root.apex &&
          alias.projectId === root.project &&
          [prior.id, target.id].includes(alias.deploymentId),
        "Another deployment won the alias. No promotion will be replayed.",
      );
      const op = project.lastAliasRequest;
      if (op?.toDeploymentId === target.id)
        check(
          op.type === "promote" &&
            op.fromDeploymentId === prior.id &&
            !["failed", "skipped"].includes(op.jobStatus),
          "The expected promotion failed or was superseded.",
        );
      if (
        alias.deploymentId === target.id &&
        (!op ||
          (op.toDeploymentId === target.id && op.jobStatus === "succeeded"))
      ) {
        const after = await serving(before.d);
        const result = { id: after.d.id, kind: kind(after.d, config) };
        check(
          result.id === target.id &&
            after.devId === before.devId &&
            after.wwwRedirect === before.wwwRedirect,
          "Public routing drifted during promotion readback.",
        );
        if (after.ready) return result;
      }
      await pause(3000);
    }
    throw new ReleaseCheckError(
      "Promotion outcome is unknown. Inspect the existing alias operation before proceeding.",
    );
  }

  let lastProof;
  async function retirement(held, expected, install) {
    if (install) await authorize();
    const served = await serving();
    const role = kind(served.d, config);
    check(
      held ? role === "held" && served.d.id === held.id : role === "open",
      "Current Production alias differs from the expected enrollment stage.",
    );
    // Recovery may find an open stage after a lost response, even if the held
    // deployment still serves. Admit that stage only under release-owned 741.
    const opened = await findStage("open");
    if (opened || role === "open") await reopened();
    async function readInventory() {
      const rootInventory = await inventory(api, config, served.d.id, !!opened);
      const childOrigins = await listLegacyChildOrigins(api, rootInventory);
      return {
        ...rootInventory,
        childOrigins,
        fingerprint: digest({ root: rootInventory.fingerprint, childOrigins }),
      };
    }
    const inv = await readInventory();
    const beforeWrite = async () => {
      await authorize();
      await expectCurrent({ id: served.d.id, kind: role });
      check(
        (await readInventory()).fingerprint === inv.fingerprint,
        "Retirement inventory changed before the firewall write.",
      );
    };
    const policy = await firewall(
      api,
      config,
      inv,
      install,
      beforeWrite,
      authorize,
    );
    const immutable = new Set(inv.deployments.map((d) => d.url));
    const policyAge = Date.now() - Date.parse(policy.activeAt);
    const settling = install && policyAge >= 0 && policyAge < 120_000;
    await verifyChildRetirement(
      api,
      inv.childOrigins,
      fetcher,
      settling ? pause : undefined,
    );
    await verifyOrphanedPreviewHealth(inv.orphanedPreviews, fetcher);
    const anonymousChallenges = await mapBatches(
      inv.origins,
      async ([host, id]) => {
        let challenged = false;
        for (const access of inv.access) {
          const res = await api.http(host, id, access);
          await res.body?.cancel();
          if (
            res.status === 403 &&
            res.headers.get("x-vercel-mitigated") === "deny" &&
            res.headers.get("x-vercel-id")
          )
            continue;
          check(
            !access.authenticated &&
              isAnonymousSsoChallenge(
                res,
                host,
                inv.ssoType,
                immutable.has(host),
              ),
            `The active WAF deny is not observable on ${host} for all required access paths.`,
          );
          challenged = true;
        }
        return challenged;
      },
    );
    // Test each retired legacy ID on the public entry point under each of the
    // provider's pin transports. All must resolve to the currently served app.
    await api.publicPins(served.d.id, (probe) =>
      mapBatches(inv.deployments, async ({ id }) => {
        for (const options of [
          { path: `/api/health?dpl=${id}` },
          { headers: { "x-deployment-id": id } },
          { headers: { cookie: `__vdpl=${id}` } },
        ]) {
          const result = await probe({
            ...options,
            headers: {
              origin: `https://${root.apex}`,
              "sec-fetch-site": "same-origin",
              "sec-fetch-dest": "empty",
              "sec-fetch-mode": "cors",
              ...options.headers,
            },
          });
          await verifyHealthResponse(result, served.d, config);
        }
      }),
    );
    const after = await serving();
    check(
      after.d.id === served.d.id &&
        after.devId === served.devId &&
        after.wwwRedirect === served.wwwRedirect,
      "Public or Development routing drifted during retirement proof.",
    );
    const again = await readInventory();
    check(
      again.fingerprint === inv.fingerprint &&
        digest(await firewall(api, config, again, false)) === digest(policy),
      "Retirement inventory or active WAF changed during HTTP verification.",
    );
    const identity = digest({
      release: config.releaseId,
      inventory: inv.fingerprint,
      policy,
      devId: after.devId,
      www: after.wwwRedirect,
    });
    if (expected)
      check(
        expected.identity === identity &&
          (expected.servingId !== after.d.id ||
            expected.aliasUpdatedAt === after.aliasUpdatedAt),
        "Active retirement proof changed during the drain.",
      );
    // HTTP Date is truncated to seconds. Its upper bound, obtained after all
    // probes, is the conservative start for a full invocation-duration wait.
    const { date } = await api.binding();
    const proof = {
      count: inv.deployments.length,
      legacyDeploymentIds: inv.deployments.map((d) => d.id),
      maxInvocationSeconds: 1800,
      servingId: after.d.id,
      aliasUpdatedAt: after.aliasUpdatedAt,
      hosts: inv.origins.length,
      orphanedPreviewHosts: inv.orphanedPreviews.length,
      childHosts: inv.childOrigins.length,
      anonymousSsoChallenges: anonymousChallenges.filter(Boolean).length,
      identity,
      ruleId: policy.id,
      firewallVersion: policy.version,
      cutoffAt: new Date(date + 1000).toISOString(),
    };
    lastProof = proof;
    return proof;
  }

  return {
    current,
    async preflight() {
      await Promise.all([verifyTeamPlan(api), verifyFirewallReady(api)]);
      const live = await preflightRoutes(api, config);
      await Promise.all([
        listLegacyChildOrigins(api, live),
        verifyOrphanedPreviewHealth(live.orphanedPreviews, fetcher),
      ]);
    },
    async hold(previous) {
      const prior = await expectCurrent(previous);
      if (prior.kind === "held") return prior;
      check(
        prior.kind === "predecessor",
        "Only the recorded predecessor can be promoted to held.",
      );
      return promote("paused", prior);
    },
    retire: (held) => retirement(held, lastProof, true),
    verifyRetired: (held, proof) => retirement(held, proof ?? lastProof, false),
    async open(held) {
      await authorize();
      await reopened();
      await retirement(held, lastProof, false);
      return promote("open", await expectCurrent(held));
    },
  };
}
