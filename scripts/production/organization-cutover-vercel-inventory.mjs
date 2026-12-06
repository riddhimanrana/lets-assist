import { createHash } from "node:crypto";
import {
  aliasApplications,
  check,
  generated,
  mapBatches,
  root,
  rootAliasGrantsAllowed,
  rootFallback,
} from "./organization-cutover-vercel-provider.mjs";

import {
  observations,
  readRoot,
  selectRoot,
} from "./organization-cutover-child-origins.mjs";

export const digest = (obj) =>
  createHash("sha256")
    .update(
      JSON.stringify(obj, (_, value) =>
        value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(
              Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
            )
          : value,
      ),
    )
    .digest("hex");
const terminal = new Set(["CANCELED", "ERROR", "DELETED"]);
export const pending = new Set(["INITIALIZING", "QUEUED", "BUILDING"]);
export function ownedMode(deployment, config) {
  if (deployment.meta?.organizationCutoverRelease !== config.releaseId)
    return null;
  const mode = deployment.meta.organizationCutoverMode;
  check(
    ["paused", "open"].includes(mode) &&
      deployment.gitSource?.type === "github" &&
      String(deployment.gitSource.repoId) === root.repo &&
      deployment.gitSource.sha === config.source &&
      deployment.meta.productionReleaseSha === config.source &&
      deployment.meta.organizationCutoverAccepted === config.accepted,
    "Release-owned stage has conflicting Git identity or enrollment metadata.",
  );
  return mode;
}

// Vercel preserves the PROMOTED substate after another deployment takes over.
// A terminal build may be replaced only if neither its history nor the current
// project/deployment alias inventories show a serving or promotion attempt.
export async function verifyUnservedStages(api, deployments) {
  const [{ project }, aliases] = await Promise.all([
    api.binding(),
    api.pages("/v4/aliases", "aliases", { projectId: root.project }),
  ]);
  await mapBatches(deployments, async (d) => {
    const assignments = await api.get(`/v2/deployments/${d.id}/aliases`);
    const operation = project.lastAliasRequest;
    check(
      d.aliasAssigned === false &&
        (d.aliasAssignedAt == null || d.aliasAssignedAt === false) &&
        (d.readySubstate == null || d.readySubstate === "STAGED") &&
        !d.aliasFinal &&
        [d.alias, d.automaticAliases, d.userAliases].every(
          (names) =>
            names == null || (Array.isArray(names) && names.every(generated)),
        ) &&
        operation?.fromDeploymentId !== d.id &&
        operation?.toDeploymentId !== d.id &&
        !aliases.some((a) => a.deploymentId === d.id) &&
        Array.isArray(assignments.aliases) &&
        assignments.aliases.length === 0 &&
        !assignments.pagination?.next,
      "A failed stage has ambiguous serving or promotion history. Reconcile it before creating a replacement.",
    );
  });
}

export function skewCoverage(project, createdAt, date) {
  check(
    Number.isSafeInteger(createdAt) && createdAt > 0 && createdAt <= date,
    "Missing or future deployment creation time.",
  );
  const boundary = project.skewProtectionBoundaryAt;
  const maxAge = project.skewProtectionMaxAge;
  // Provider units: absolute milliseconds and duration in seconds respectively.
  // A missing or zero age is not evidence that old requests have expired.
  if (
    Number.isSafeInteger(boundary) &&
    boundary > createdAt &&
    boundary <= date
  )
    return;
  if (
    Number.isSafeInteger(maxAge) &&
    maxAge > 0 &&
    date - createdAt > maxAge * 1000
  )
    return;
  check(
    false,
    "A legacy deployment remains eligible for skew routing or has no verifiable skew cutoff/max age.",
  );
}

export async function verifyTeamPlan(api) {
  const team = await api.get(`/v2/teams/${root.team}`);
  check(
    team.id === root.team && team.billing?.plan === "pro",
    "The invocation ceiling requires the authenticated root Pro team.",
  );
}

// A root-owned Preview alias can contain a snapshot of a Production fallback.
// For immutable URLs the READY same-commit deployment wins. Branch URLs look
// up their branch and fallback hosts dynamically. A deleted primary can leave
// a live fallback or an alias with no available deployment.
async function verifyOtherRootAliases(
  api,
  aliases,
  legacyIds,
  releaseIds,
  currentPredecessor,
) {
  const roots = observations((ref) => readRoot(api, ref));
  const candidates = [];
  for (const alias of aliases.values()) {
    if (legacyIds.has(alias.deploymentId) || alias.microfrontends == null)
      continue;
    const apps = aliasApplications(alias);
    const [app] = apps;
    const ids = [
      app.deploymentId,
      app.branchDeploymentId,
      app.fallbackDeploymentId,
    ].filter(Boolean);
    const snapshot = apps.some((entry) =>
      [
        entry.deploymentId,
        entry.branchDeploymentId,
        entry.fallbackDeploymentId,
      ].some(Boolean),
    );
    if (snapshot) {
      check(
        !app.deploymentId || app.deploymentId === alias.deploymentId,
        "Root alias and pinned default deployment disagree.",
      );
      if (!ids.some((id) => legacyIds.has(id))) continue;
    } else {
      check(
        app.fallbackHost === root.dev || generated(app.fallbackHost),
        "Unaccounted root microfrontend fallback hostname.",
      );
    }
    candidates.push({ alias, apps, snapshot });
  }
  const observed = await mapBatches(
    candidates,
    async ({ alias, apps, snapshot }) => {
      const selected = await selectRoot(apps, false, roots);
      check(
        !selected ||
          !legacyIds.has(selected.id) ||
          selected.target === "production",
        "A legacy root changed environment during Preview inventory.",
      );
      if (
        !selected ||
        selected.target !== "production" ||
        releaseIds.has(selected.id)
      )
        return null;
      const [app] = apps;
      if (
        !snapshot &&
        selected.id === currentPredecessor &&
        app.fallbackHost === rootFallback &&
        (!app.branchAlias || !(await roots.get(app.branchAlias)))
      )
        return null;
      check(
        snapshot &&
          legacyIds.has(selected.id) &&
          generated(alias.alias) &&
          app.deploymentId === alias.deploymentId &&
          !legacyIds.has(alias.deploymentId),
        "An unretired microfrontend alias can select a legacy or unverified root deployment.",
      );
      // A deleted Preview can retain its Production fallback. Only quarantine an
      // orphan after both its direct deployment and hostname have disappeared.
      const [record, byId, byHost] = await Promise.all([
        api.get(`/v4/aliases/${alias.alias}`),
        api.detail(alias.deploymentId, true),
        api.detail(alias.alias, true),
      ]);
      check(
        !byId &&
          !byHost &&
          record.alias === alias.alias &&
          record.projectId === root.project &&
          (!record.ownerId || record.ownerId === root.team) &&
          record.deploymentId === alias.deploymentId &&
          !record.redirect &&
          !alias.redirect &&
          rootAliasGrantsAllowed(record, true) &&
          rootAliasGrantsAllowed(alias, true) &&
          digest(aliasApplications(record)) === digest(apps),
        "An unretired microfrontend alias lacks a verified orphan binding.",
      );
      return {
        host: alias.alias,
        previewId: alias.deploymentId,
        fallbackId: selected.id,
        selectors: digest(apps),
      };
    },
  );
  await roots.revalidate();
  return observed.filter(Boolean).sort((a, b) => a.host.localeCompare(b.host));
}

async function readyDeployments(api, rows) {
  return mapBatches(
    rows.filter((row) => !terminal.has(row.readyState)),
    async (row) => {
      check(
        row.readyState === "READY",
        "Nonterminal or blocked Production deployment must settle before retirement.",
      );
      const d = await api.detail(row.uid);
      check(
        d.readyState === "READY" &&
          d.target === "production" &&
          d.url === row.url &&
          d.createdAt === row.createdAt,
        "Production deployment changed during inventory.",
      );
      return d;
    },
  );
}

export async function preflightRoutes(api, config) {
  const { microfrontendGroupId, project, date } = await api.binding();
  if (!microfrontendGroupId)
    return { microfrontendGroupId, deployments: [], orphanedPreviews: [] };
  const [details, aliases] = await Promise.all([
    api.list().then((rows) => readyDeployments(api, rows)),
    api.pages("/v4/aliases", "aliases", { projectId: root.project }),
  ]);
  const legacy = details.filter((d) => !ownedMode(d, config));
  check(
    legacy.some((d) => d.id === config.previousDeployment),
    "Missing current predecessor in preflight.",
  );
  await mapBatches(legacy, async (d) => {
    skewCoverage(project, d.createdAt, date);
    await api.verifyHostAlias(d.url, d);
  });
  const byHost = new Map(aliases.map((a) => [a.alias, a]));
  check(
    byHost.size === aliases.length &&
      aliases.every((a) => a.projectId === root.project),
    "Unexpected duplicate or foreign project alias in preflight.",
  );
  const orphanedPreviews = await verifyOtherRootAliases(
    api,
    byHost,
    new Set(legacy.map((d) => d.id)),
    new Set(details.filter((d) => ownedMode(d, config)).map((d) => d.id)),
    config.previousDeployment,
  );
  return { microfrontendGroupId, deployments: legacy, orphanedPreviews };
}

export async function inventory(api, config, publicId, allowOpen) {
  const [{ project, date, microfrontendGroupId }, rows, aliases] =
    await Promise.all([
      api.binding(),
      api.list(),
      api.pages("/v4/aliases", "aliases", { projectId: root.project }),
      verifyTeamPlan(api),
    ]);
  const details = await readyDeployments(api, rows);
  const held = details.filter((d) => ownedMode(d, config) === "paused");
  const opened = details.filter((d) => ownedMode(d, config) === "open");
  check(
    held.length === 1 &&
      opened.length <= (allowOpen ? 1 : 0) &&
      [held[0]?.id, opened[0]?.id].includes(publicId),
    "Release stages or serving identity changed during retirement.",
  );
  const legacy = details
    .filter((d) => !ownedMode(d, config))
    .sort((a, b) => a.id.localeCompare(b.id));
  check(
    legacy.some((d) => d.id === config.previousDeployment),
    "Recorded predecessor is missing from the legacy inventory.",
  );
  for (const d of legacy) {
    check(
      d.plan === "pro" &&
        !d.services?.length &&
        Object.values(d.functions ?? {}).every(
          (f) =>
            !f.experimentalTriggers?.length &&
            (f.maxDuration == null ||
              (Number.isSafeInteger(f.maxDuration) && f.maxDuration <= 1800)),
        ),
      "Legacy deployment has a different plan, an unbounded service/trigger or an unsupported invocation duration.",
    );
    check(
      d.createdAt < held[0].createdAt,
      "Another Production release appeared after the held stage.",
    );
    skewCoverage(project, d.createdAt, date);
  }
  const legacyIds = new Set(legacy.map((d) => d.id));
  const assigned = new Map();
  function add(host, id) {
    check(
      generated(host) && (!assigned.has(host) || assigned.get(host) === id),
      "Conflicting legacy generated hostname.",
    );
    assigned.set(host, id);
  }
  const knownAliases = new Map();
  for (const a of aliases) {
    check(
      a.projectId === root.project &&
        typeof a.alias === "string" &&
        !knownAliases.has(a.alias),
      "Duplicate or misbound alias in the project inventory.",
    );
    knownAliases.set(a.alias, a);
    if (!legacyIds.has(a.deploymentId)) {
      check(
        generated(a.alias) || [root.apex, root.www, root.dev].includes(a.alias),
        "Unexpected custom domain in the root project alias inventory.",
      );
      continue;
    }
    if (a.alias === root.www && a.redirect === root.apex) continue;
    check(
      !a.redirect && rootAliasGrantsAllowed(a, true),
      "Legacy alias has an unaccounted protection bypass or redirect.",
    );
    if (microfrontendGroupId) aliasApplications(a);
    else
      check(
        a.microfrontends == null,
        "Unexpected legacy alias microfrontend routing.",
      );
    add(a.alias, a.deploymentId);
  }
  const orphanedPreviews = microfrontendGroupId
    ? await verifyOtherRootAliases(
        api,
        knownAliases,
        legacyIds,
        new Set([...held, ...opened].map((d) => d.id)),
      )
    : [];

  // Deployment.alias is historical. Reconcile its additional names against
  // current assignments; never send credentials to an old name on that basis.
  const historical = new Set();
  await mapBatches(details, async (d) => {
    const current = await api.get(`/v2/deployments/${d.id}/aliases`);
    check(
      Array.isArray(current.aliases) && !current.pagination?.next,
      "Incomplete deployment alias list.",
    );
    const old = legacyIds.has(d.id);
    if (old) add(d.url, d.id);
    for (const a of current.aliases) {
      check(
        generated(a.alias) || [root.apex, root.www].includes(a.alias),
        "Unexpected custom domain on a Production deployment.",
      );
      const known = knownAliases.get(a.alias);
      check(
        !known || known.deploymentId === d.id,
        "Deployment and project alias inventories disagree.",
      );
      if (old) {
        if (
          a.alias === root.www &&
          a.redirect === root.apex &&
          known?.redirect === root.apex
        )
          continue;
        check(
          rootAliasGrantsAllowed(a, true) && !a.redirect,
          "Legacy deployment alias has an unaccounted bypass or redirect.",
        );
        add(a.alias, d.id);
      }
    }
    for (const host of [
      ...(d.alias ?? []),
      ...(d.automaticAliases ?? []),
      ...(d.userAliases ?? []),
      ...(d.aliasFinal ? [d.aliasFinal] : []),
    ]) {
      check(
        generated(host) || [root.apex, root.www].includes(host),
        "Unexpected historical custom Production hostname.",
      );
      if (generated(host) && !knownAliases.has(host) && !assigned.has(host))
        historical.add(host);
    }
  });
  await mapBatches([...historical], async (host) => {
    const d = await api.detail(host, true);
    if (d && legacyIds.has(d.id)) add(host, d.id);
    else
      check(
        !d ||
          d.target !== "production" ||
          details.some((known) => known.id === d.id),
        "Historical hostname leads to an unaccounted Production deployment.",
      );
  });
  for (const [host, id] of assigned) {
    const a = knownAliases.get(host);
    check(
      !a ||
        (a.deploymentId === id &&
          !a.redirect &&
          rootAliasGrantsAllowed(a, true)),
      "Generated deployment URL ownership or bypass inventory changed.",
    );
  }
  const origins = [...assigned].sort(([a], [b]) => a.localeCompare(b));
  const routing = await mapBatches(origins, async ([host, id]) => {
    const live = await api.detail(host);
    check(
      live.id === id && live.target === "production",
      "Legacy hostname changed owner or environment before retirement.",
    );
    const routes = await api.verifyHostAlias(host, live);
    const listed = knownAliases.get(host);
    check(
      !microfrontendGroupId ||
        !listed ||
        digest(aliasApplications(listed)) === digest(routes),
      "Microfrontend routing differs between the project and hostname alias inventories.",
    );
    return routes;
  });
  const deployments = legacy.map(({ id, url, createdAt }) => ({
    id,
    url,
    createdAt,
  }));
  const ssoType = project.ssoProtection?.deploymentType ?? null;
  const access = api.proofAccess();
  return {
    held: held[0],
    origins,
    orphanedPreviews,
    deployments,
    ssoType,
    access,
    microfrontendGroupId,
    fingerprint: digest({
      origins,
      ...(microfrontendGroupId
        ? { microfrontendGroupId, routing, orphanedPreviews }
        : {}),
      deployments,
      ssoType,
      access,
      held: held[0].id,
      boundary: project.skewProtectionBoundaryAt ?? null,
      maxAge: project.skewProtectionMaxAge ?? null,
    }),
  };
}
