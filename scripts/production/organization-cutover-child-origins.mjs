import { isDeepStrictEqual } from "node:util";
import targets from "../../lib/plugins/application-deployment-targets.json" with { type: "json" };
import {
  check,
  deploymentId,
  generated,
  mapBatches,
  root,
} from "./organization-cutover-vercel-provider.mjs";

export const childProjectId = targets["dvhs-csf"].projectId;
const snapshotKeys = [
  "deploymentId",
  "branchDeploymentId",
  "fallbackDeploymentId",
];
const missingStates = new Set(["CANCELED", "DELETED"]);
const rootHost = (host) =>
  generated(host) || [root.apex, root.www, root.dev].includes(host);

function checkAlias(alias, host, project) {
  const grants = Object.values(alias?.protectionBypass ?? {});
  check(
    alias?.alias === host &&
      alias.projectId === project &&
      (alias.ownerId == null || alias.ownerId === root.team) &&
      deploymentId(alias.deploymentId) &&
      (alias.deployment == null ||
        alias.deployment.id === alias.deploymentId) &&
      !alias.deletedAt &&
      !alias.redirect &&
      (project === root.project ||
        grants.every((grant) => grant?.scope === "shareable-link")),
    "Unverified project, deployment or access binding on a routing alias.",
  );
}

function applications(alias) {
  const mfe = alias.microfrontends;
  check(
    isDeepStrictEqual(Object.keys(mfe ?? {}).sort(), [
      "applications",
      "defaultApp",
    ]) &&
      isDeepStrictEqual(mfe.defaultApp, { projectId: root.project }) &&
      Array.isArray(mfe.applications) &&
      mfe.applications.length === 2,
    "Incomplete child microfrontend routing or foreign default application.",
  );
  return [root.project, childProjectId].map((id) => {
    const app = mfe.applications.find((entry) => entry?.projectId === id);
    const validHost = id === root.project ? rootHost : generated;
    check(
      app &&
        Object.keys(app).every((key) =>
          [
            "projectId",
            "branchAlias",
            "fallbackHost",
            ...snapshotKeys,
          ].includes(key),
        ) &&
        ["branchAlias", "fallbackHost"].every(
          (key) => !(key in app) || validHost(app[key]),
        ) &&
        snapshotKeys.every((key) => !(key in app) || deploymentId(app[key])),
      "Unknown project or selector in child microfrontend alias routing.",
    );
    return app;
  });
}

async function childInventory(api) {
  const params = { projectId: childProjectId };
  const [aliasRows, deploymentRows] = await Promise.all([
    api.pages("/v4/aliases", "aliases", params),
    api.pages("/v7/deployments", "deployments", params),
  ]);
  const aliases = new Map(),
    deployments = new Map(),
    immutable = new Map();
  for (const row of deploymentRows) {
    check(
      row?.projectId === childProjectId &&
        row.ownerId === root.team &&
        deploymentId(row.uid) &&
        (row.id == null || row.id === row.uid) &&
        generated(row.url) &&
        !deployments.has(row.uid) &&
        !immutable.has(row.url) &&
        ["READY", "CANCELED", "ERROR", "DELETED"].includes(row.readyState),
      "Child deployment inventory is unsettled, duplicated or misbound.",
    );
    deployments.set(row.uid, { url: row.url, state: row.readyState });
    immutable.set(row.url, row.uid);
  }
  for (const alias of aliasRows) {
    check(
      generated(alias?.alias) && !aliases.has(alias.alias),
      "Unknown or duplicate child hostname.",
    );
    checkAlias(alias, alias.alias, childProjectId);
    check(
      !immutable.has(alias.alias) ||
        immutable.get(alias.alias) === alias.deploymentId,
      "Immutable child alias points to a different deployment.",
    );
    aliases.set(alias.alias, {
      id: alias.deploymentId,
      apps: applications(alias),
      sharedLink: Object.keys(alias.protectionBypass ?? {}).length > 0,
    });
  }
  return { aliases, deployments, immutable };
}

async function optionalRead(api, path) {
  const reply = await api.request(path, {}, { allowMissing: true });
  if (reply === null) return null;
  check(
    reply?.data && typeof reply.data === "object",
    "Incomplete Vercel readback.",
  );
  return reply.data;
}

async function readDeployment(api, project, ref) {
  const d = await optionalRead(api, `/v13/deployments/${ref}`);
  if (!d) return null;
  check(
    d.projectId === project &&
      d.ownerId === root.team &&
      deploymentId(d.id) &&
      (!deploymentId(ref) || ref === d.id) &&
      generated(d.url) &&
      typeof d.readyState === "string",
    "Deployment lookup has a foreign or incomplete binding.",
  );
  return {
    id: d.id,
    url: d.url,
    state: d.readyState,
    target: d.target ?? null,
  };
}

export async function readRoot(api, ref) {
  const d = await readDeployment(api, root.project, ref);
  if (!deploymentId(ref)) {
    const alias = await optionalRead(api, `/v4/aliases/${ref}`);
    if (alias) {
      checkAlias(alias, ref, root.project);
      if (!d) {
        const stale = await readDeployment(
          api,
          root.project,
          alias.deploymentId,
        );
        check(
          !stale || missingStates.has(stale.state),
          "Missing root hostname still has a live alias target.",
        );
      } else {
        check(
          alias.deploymentId === d.id,
          "Moving root hostname and alias disagree.",
        );
      }
    } else {
      check(!d, "Moving root hostname has no provider alias.");
    }
  }
  if (!d || missingStates.has(d.state)) return null;
  check(
    d.state === "READY",
    "Microfrontend root selector has an unsettled deployment.",
  );
  return d;
}

// Promise caching coalesces shared branch hosts, deleted snapshots and orphan
// deployment IDs. Re-read every consulted key before returning the inventory,
// including negative lookups that determined a lower-priority selection.
export function observations(read) {
  const seen = new Map();
  return {
    get(key) {
      if (!seen.has(key)) seen.set(key, read(key));
      return seen.get(key);
    },
    async revalidate() {
      await mapBatches([...seen], async ([key, first]) => {
        check(
          isDeepStrictEqual(await first, await read(key)),
          "Microfrontend deployment binding changed during inventory.",
        );
      });
    },
  };
}

export async function selectRoot(apps, immutable, roots) {
  const [app] = apps;
  const snapshot = apps.some((entry) =>
    snapshotKeys.some((key) => key in entry),
  );
  check(
    !immutable || snapshot,
    "Immutable child origin has no verifiable snapshot selectors.",
  );
  // GET /v4/aliases: commit aliases only consult the three creation-time
  // snapshots. Branch and Production aliases consult moving hostnames.
  if (!snapshot) {
    check(
      apps.every((entry) => entry.fallbackHost),
      "Moving child alias lacks its fallback host.",
    );
  }
  const refs = snapshot
    ? snapshotKeys.map((key) => app[key])
    : [app.branchAlias, app.fallbackHost];
  for (const ref of new Set(refs.filter(Boolean))) {
    const selected = await roots.get(ref);
    if (selected) return selected;
  }
  return null;
}

export async function listLegacyChildOrigins(api, inv) {
  if (inv.microfrontendGroupId === null) return [];
  check(
    inv.microfrontendGroupId === root.group && Array.isArray(inv.deployments),
    "Missing or unreviewed child microfrontend group or legacy inventory.",
  );
  const legacy = new Set(inv.deployments.map((d) => d?.id));
  check(
    legacy.size === inv.deployments.length && [...legacy].every(deploymentId),
    "Invalid or duplicate legacy root deployment.",
  );

  const inventory = await childInventory(api);
  const { aliases, deployments, immutable } = inventory;
  const roots = observations((ref) => readRoot(api, ref));
  const children = observations((ref) =>
    readDeployment(api, childProjectId, ref),
  );
  const hosts = [...new Set([...aliases.keys(), ...immutable.keys()])].sort();
  const rows = await mapBatches(hosts, async (host) => {
    const listed = aliases.get(host);
    const [alias, direct] = await Promise.all([
      optionalRead(api, `/v4/aliases/${host}`),
      children.get(host),
    ]);
    if (!listed) {
      check(
        !alias && !direct,
        "Resolvable immutable child origin is absent from the alias inventory.",
      );
      return null;
    }
    checkAlias(alias, host, childProjectId);
    check(
      alias.deploymentId === listed.id &&
        Object.keys(alias.protectionBypass ?? {}).length > 0 ===
          listed.sharedLink &&
        isDeepStrictEqual(applications(alias), listed.apps),
      "Child alias binding changed during inventory.",
    );

    const selected = await selectRoot(listed.apps, immutable.has(host), roots);
    const old = selected !== null && legacy.has(selected.id);
    check(
      !old || !listed.sharedLink,
      "A legacy root is reachable through a shared child link.",
    );
    check(
      !old || selected.target === "production",
      "Legacy root was reclassified outside Production.",
    );

    const row = deployments.get(listed.id);
    if (!row) {
      const idLookup = await children.get(listed.id);
      check(
        !direct && !idLookup && !old,
        "Orphan child alias still resolves or selects a legacy root.",
      );
      return null;
    }
    check(
      direct?.id === listed.id &&
        direct.url === row.url &&
        direct.state === row.state &&
        row.state === "READY",
      "Child hostname and deployment inventories disagree.",
    );
    return old ? { host, deploymentId: listed.id } : null;
  });
  await roots.revalidate();
  await children.revalidate();
  check(
    isDeepStrictEqual(await childInventory(api), inventory),
    "Child project alias or deployment inventory changed during enumeration.",
  );
  return rows.filter(Boolean);
}
