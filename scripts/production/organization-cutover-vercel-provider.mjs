import { isDeepStrictEqual } from "node:util";
import committedRouting from "../../microfrontends.json" with { type: "json" };
import targets from "../../lib/plugins/application-deployment-targets.json" with { type: "json" };
import { ReleaseCheckError } from "./app-release-checks.mjs";

export const root = Object.freeze({
  project: "prj_XUDpEktrouxF4dc2VGMegoL00dlE",
  group: "mfe_W64mCurqcnCgOvWojPr0FoRQUluS",
  team: "team_CjhwP5Wl7iAhbDrSFJRFxJjE",
  repo: "713042374",
  apex: "lets-assist.com",
  www: "www.lets-assist.com",
  dev: "dev.lets-assist.com",
  predecessorSha: "cc209a4d9b47513f8189a83390f3cd6e97f488cf",
});
const rootName = "lets-assist";
const child = targets["dvhs-csf"];
const childRoute =
  "/organization/:organizationId/plugins/dvhs-csf/access-proof";
// The signed dvhs-csf/v1.2.31 Production artifact deployed by workflow
// 34652150007. Its delegated health handler is GET-only; the other prefix
// serves namespaced assets. The root owns the enrollment routes and actions.
const childDeployment = "dpl_FQY8bdXyycMxBoLi5eRY5i8Tj2AC";
export const rootFallback = "lets-assist-prod-lets-assist-team.vercel.app";
const childFallback = "lets-assist-csf-prod-lets-assist-team.vercel.app";
const expectedConfig = {
  ...committedRouting,
  applications: {
    [rootName]: {
      ...committedRouting.applications[rootName],
      projectId: root.project,
    },
    [child.routingApplication]: {
      ...committedRouting.applications[child.routingApplication],
      projectId: child.projectId,
    },
  },
};

function verifyMember(project, isRoot) {
  const mfe = project?.microfrontends;
  check(
    project?.accountId === root.team &&
      project.id === (isRoot ? root.project : child.projectId) &&
      project.name === (isRoot ? rootName : child.projectName) &&
      mfe?.enabled === true &&
      isDeepStrictEqual(mfe.groupIds, [root.group]) &&
      mfe.isDefaultApp === isRoot &&
      mfe.defaultRoute === (isRoot ? "/" : childRoute) &&
      [undefined, false].includes(mfe.doNotRouteWithMicrofrontendsRouting) &&
      [undefined, false].includes(mfe.doNotInheritDefaultAppManagedRules),
    "Vercel microfrontend project, group or default application changed.",
  );
}

function verifyChild(d) {
  check(
    d?.id === childDeployment &&
      d.ownerId === root.team &&
      d.projectId === child.projectId &&
      d.name === child.projectName &&
      d.target === "production" &&
      d.readyState === "READY" &&
      d.meta?.githubCommitSha === "f742c18df694e4c9e77ea68e2ea9eddc96556c01" &&
      d.meta.pluginKey === "dvhs-csf" &&
      d.meta.pluginVersion === "1.2.31" &&
      d.meta.releaseTag === "dvhs-csf/v1.2.31" &&
      d.microfrontends?.isDefaultApp === false &&
      d.microfrontends.defaultAppProjectName === rootName &&
      d.microfrontends.defaultRoute === childRoute &&
      isDeepStrictEqual(d.microfrontends.groupIds, [root.group]),
    "The CSF fallback differs from the reviewed read-only child deployment.",
  );
}

function verifyConfig(data) {
  const apps = data?.config?.applications;
  check(
    Object.keys(committedRouting.applications).length === 2 &&
      isDeepStrictEqual(data?.config, expectedConfig) &&
      data.config.options.disableOverrides === true &&
      !Object.hasOwn(apps[rootName], "routing") &&
      !Object.hasOwn(apps[child.routingApplication], "assetPrefix") &&
      isDeepStrictEqual(apps[child.routingApplication].routing, [
        {
          group: "dvhs-csf-health",
          paths: ["/api/plugins/dvhs-csf/health", "/vc-ap-5431dc/:path*"],
        },
      ]),
    "Vercel microfrontend routing differs from the committed root configuration.",
  );
}

const deploymentSelectors = [
  "deploymentId",
  "branchDeploymentId",
  "fallbackDeploymentId",
];
// /v4/aliases exposes production, branch and immutable routing records. Only
// the immutable form may pin a deployment. Reject unknown selectors.
export function aliasApplications(alias) {
  const mfe = alias.microfrontends;
  const apps = mfe?.applications;
  check(
    isDeepStrictEqual(Object.keys(mfe ?? {}).sort(), [
      "applications",
      "defaultApp",
    ]) &&
      isDeepStrictEqual(mfe.defaultApp, { projectId: root.project }) &&
      Array.isArray(apps) &&
      apps.length === 2,
    "Unrecognized microfrontend alias routing or default application.",
  );
  function app(projectId, name) {
    const app = apps.find((a) => a?.projectId === projectId);
    check(
      app &&
        Object.keys(app).every((key) =>
          [
            "projectId",
            "fallbackHost",
            "branchAlias",
            ...deploymentSelectors,
          ].includes(key),
        ) &&
        (!Object.hasOwn(app, "branchAlias") ||
          (generated(app.branchAlias) &&
            app.branchAlias.startsWith(name + "-git-") &&
            app.branchAlias.endsWith("-lets-assist-team.vercel.app"))) &&
        deploymentSelectors.every(
          (key) => !Object.hasOwn(app, key) || deploymentId(app[key]),
        ),
      "Unreviewed microfrontend project or alias selector.",
    );
    return app;
  }
  return [app(root.project, rootName), app(child.projectId, child.projectName)];
}

function verifyMovingAlias(alias) {
  const [host, plugin] = aliasApplications(alias);
  check(
    isDeepStrictEqual(host, {
      projectId: root.project,
      fallbackHost: rootFallback,
    }) &&
      isDeepStrictEqual(plugin, {
        projectId: child.projectId,
        fallbackHost: childFallback,
      }),
    "Public microfrontend alias no longer follows the two Production fallback hosts.",
  );
}
export const generated = (s) =>
  typeof s === "string" &&
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/u.test(s);
export const deploymentId = (s) =>
  typeof s === "string" && /^dpl_[a-zA-Z0-9]+$/u.test(s);
export function check(ok, message) {
  if (!ok) throw new ReleaseCheckError(message);
}
export async function mapBatches(items, fn) {
  const values = [];
  for (let at = 0; at < items.length; at += 5)
    values.push(...(await Promise.all(items.slice(at, at + 5).map(fn))));
  return values;
}
function safeHost(host) {
  return generated(host) || [root.apex, root.www, root.dev].includes(host);
}

// Share links admit a viewer through Deployment Protection. The project WAF
// still evaluates the request. The retirement proof requires its explicit deny.
export function rootAliasGrantsAllowed(alias, legacy) {
  const grants = alias.protectionBypass ?? {};
  return (
    typeof grants === "object" &&
    !Array.isArray(grants) &&
    Object.values(grants).every(
      (g) => legacy && generated(alias.alias) && g?.scope === "shareable-link",
    )
  );
}

export function vercelProvider(
  env,
  fetcher,
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
) {
  check(
    env.VERCEL_TEAM_ID === root.team &&
      env.VERCEL_ROOT_PROJECT_ID === root.project &&
      String(env.EXPECTED_GITHUB_REPOSITORY_ID) === root.repo &&
      env.VERCEL_TOKEN &&
      env.VERCEL_AUTOMATION_BYPASS_SECRET &&
      !/[\r\n]/u.test(env.VERCEL_AUTOMATION_BYPASS_SECRET),
    "Missing or mismatched root Vercel project, repository or credentials.",
  );
  const bypass = env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const configured = [
    ...new Set([bypass, env.VERCEL_BYPASS_SECRET].filter(Boolean)),
  ];
  check(
    configured.every((value) => !/[\r\n]/u.test(value)),
    "Invalid root protection credential.",
  );
  let activeSlots = [];
  let microfrontendGroupId;
  // Re-read each immutable config once per fresh project observation. The
  // hostname and deployment identity are still read immediately before HTTP.
  let verifiedConfigs = new Set();
  async function request(path, params = {}, options = {}) {
    const url = new URL(path, "https://api.vercel.com");
    check(url.origin === "https://api.vercel.com", "Invalid provider origin.");
    url.search = new URLSearchParams({ ...params, teamId: root.team });
    const { method = "GET", body, allowMissing = false } = options;
    let res;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await fetcher(url, {
          method,
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(30_000),
          headers: {
            Authorization: `Bearer ${env.VERCEL_TOKEN}`,
            "Content-Type": "application/json",
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      } catch {
        throw new ReleaseCheckError(
          `Vercel ${method} transport failed. Reconcile writes by readback.`,
        );
      }
      if (method !== "GET" || res.status !== 429 || attempt >= 2) break;
      const retry = res.headers.get("retry-after");
      const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
      const retryAt =
        retry && /^\d+$/u.test(retry)
          ? Date.now() + Number(retry) * 1000
          : Date.parse(retry ?? "");
      const wait = Math.max(
        1000 * 2 ** attempt,
        reset - Date.now(),
        (retryAt || 0) - Date.now(),
      );
      if (wait > 65_000) break;
      await res.body?.cancel();
      await pause(wait + Math.floor(Math.random() * 250));
    }
    if (allowMissing && res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    check(res.ok, `Vercel ${method} ${path} returned HTTP ${res.status}.`);
    if (method !== "GET") {
      await res.body?.cancel();
      return;
    }
    try {
      return {
        data: await res.json(),
        date: Date.parse(res.headers.get("date")),
      };
    } catch {
      throw new ReleaseCheckError(
        "Vercel returned unreadable provider evidence.",
      );
    }
  }
  const get = async (path, params) => (await request(path, params)).data;
  async function pages(path, key, params) {
    const result = [];
    let until;
    for (;;) {
      const data = await get(path, {
        ...params,
        limit: "100",
        ...(until ? { until } : {}),
      });
      const next = data.pagination?.next;
      check(
        Array.isArray(data[key]) &&
          data.pagination?.count === data[key].length &&
          (next === null ||
            (Number.isSafeInteger(next) &&
              next > 0 &&
              (!until || next < until))),
        "Incomplete or non-advancing Vercel inventory pagination.",
      );
      result.push(...data[key]);
      if (next === null) return result;
      until = next;
    }
  }
  async function binding(expectedOperation) {
    const path = `/v9/projects/${root.project}`;
    const [project, config, state] = await Promise.all([
      request(path, { rollbackInfo: "true" }),
      get(`/v1/projects/${root.project}/rolling-release/config`),
      get(`/v1/projects/${root.project}/rolling-release`),
    ]);
    const p = project.data;
    check(
      p.id === root.project &&
        p.accountId === root.team &&
        p.link?.type === "github" &&
        String(p.link.repoId) === root.repo &&
        p.link.productionBranch === "main" &&
        p.autoExposeSystemEnvs === true,
      "Vercel project, Git binding or system environment changed.",
    );
    check(
      config.rollingRelease === null &&
        (state.rollingRelease === null ||
          ["COMPLETE", "ABORTED"].includes(state.rollingRelease?.state)),
      "A rolling release or rolling release configuration is active.",
    );
    check(
      !p.lastAliasRequest ||
        ["failed", "skipped", "succeeded"].includes(
          p.lastAliasRequest.jobStatus,
        ) ||
        (expectedOperation &&
          p.lastAliasRequest.fromDeploymentId === expectedOperation.from &&
          p.lastAliasRequest.toDeploymentId === expectedOperation.to &&
          p.lastAliasRequest.type === "promote" &&
          ["pending", "in-progress"].includes(p.lastAliasRequest.jobStatus)),
      "A Vercel alias operation is outstanding.",
    );
    const grants = Object.entries(p.protectionBypass ?? {});
    const automation = grants.filter(
      ([, grant]) => grant?.scope === "automation-bypass",
    );
    const integration = grants.filter(
      ([, grant]) => grant?.scope === "integration-automation-bypass",
    );
    const matched = automation.filter(([key]) => configured.includes(key));
    const primaryMatches =
      p.protectionBypass?.[bypass]?.scope === "automation-bypass";
    check(
      primaryMatches && matched.length === grants.length,
      `Vercel project credential inventory mismatch (primary matched: ${primaryMatches}, configured matches: ${matched.length}, automation grants: ${automation.length}, integration grants: ${integration.length}, other grants: ${grants.length - automation.length - integration.length}).`,
    );
    activeSlots = configured.flatMap((key, index) =>
      Object.hasOwn(p.protectionBypass, key) ? [index] : [],
    );
    const mfe = p.microfrontends;
    const direct =
      mfe == null ||
      (mfe.enabled === false && isDeepStrictEqual(mfe.groupIds, []));
    const groupId = direct ? null : root.group;
    check(
      microfrontendGroupId === undefined || microfrontendGroupId === groupId,
      "The project's microfrontend routing mode changed during the release.",
    );
    if (!direct) await verifyGroup(p);
    microfrontendGroupId = groupId;
    verifiedConfigs = new Set();
    check(
      Number.isFinite(project.date),
      "Vercel omitted the authenticated observation time.",
    );
    return { project: p, date: project.date, microfrontendGroupId };
  }
  async function verifyGroup(project) {
    verifyMember(project, true);
    const [group, productionConfig, fallback, fallbackAlias] =
      await Promise.all([
        get(`/v1/microfrontends/groups/${root.group}/projects`),
        get(
          `/v1/microfrontends/projects/${root.project}/production-mfe-config`,
        ),
        get(`/v13/deployments/${childFallback}`),
        get(`/v4/aliases/${childFallback}`),
      ]);
    check(
      Array.isArray(group?.projects) && group.projects.length === 2,
      "Unexpected Vercel microfrontend group membership.",
    );
    verifyMember(
      group.projects.find((member) => member.id === root.project),
      true,
    );
    verifyMember(
      group.projects.find((member) => member.id === child.projectId),
      false,
    );
    verifyConfig(productionConfig);
    verifyChild(fallback);
    check(
      fallbackAlias.alias === childFallback &&
        fallbackAlias.projectId === child.projectId &&
        fallbackAlias.deploymentId === childDeployment &&
        !fallbackAlias.redirect,
      "The CSF Production alias does not select the reviewed child deployment.",
    );
    verifyMovingAlias(fallbackAlias);
  }
  async function detail(idOrHost, allowMissing = false) {
    check(
      deploymentId(idOrHost) || safeHost(idOrHost),
      "Invalid deployment lookup.",
    );
    const reply = await request(
      `/v13/deployments/${idOrHost}`,
      { withGitRepoInfo: "true" },
      { allowMissing },
    );
    if (!reply) return null;
    const d = reply.data;
    check(
      d.projectId === root.project &&
        d.ownerId === root.team &&
        deploymentId(d.id) &&
        (!deploymentId(idOrHost) || d.id === idOrHost) &&
        generated(d.url),
      "Deployment lookup does not establish root project ownership.",
    );
    const mfe = d.microfrontends;
    if (microfrontendGroupId === null) {
      check(
        mfe == null,
        "Single-project deployment has unexpected microfrontend routing.",
      );
      return d;
    }
    if (mfe != null || d.readyState === "READY") {
      check(
        mfe?.isDefaultApp === true &&
          mfe.defaultAppProjectName === rootName &&
          mfe.defaultRoute === "/" &&
          isDeepStrictEqual(mfe.groupIds, [root.group]),
        "Deployment does not belong to the reviewed default microfrontend.",
      );
    }
    if (d.readyState === "READY") {
      check(
        mfe.mfeConfigUploadState === "success",
        "Ready deployment has no successful microfrontend configuration.",
      );
      const observed = verifiedConfigs;
      if (!observed.has(d.id)) {
        verifyConfig(await get(`/v1/microfrontends/${d.id}/config`));
        observed.add(d.id);
      }
    }
    return d;
  }
  async function list(sha) {
    const rows = await pages("/v7/deployments", "deployments", {
      projectId: root.project,
      target: "production",
      ...(sha ? { sha } : {}),
    });
    const ids = new Set();
    for (const row of rows) {
      check(
        deploymentId(row.uid) &&
          !ids.has(row.uid) &&
          row.projectId === root.project &&
          row.ownerId === root.team &&
          row.target === "production" &&
          (row.id == null || row.id === row.uid),
        "Duplicate or misbound deployment in the Production inventory.",
      );
      ids.add(row.uid);
    }
    return rows;
  }
  async function verifyHostAlias(host, d) {
    const record = await request(
      `/v4/aliases/${host}`,
      {},
      {
        allowMissing: microfrontendGroupId === null && d.url === host,
      },
    );
    if (!record) return null;
    const a = record.data;
    check(
      a.alias === host &&
        a.projectId === root.project &&
        a.deploymentId === d.id &&
        !a.redirect &&
        rootAliasGrantsAllowed(a, !d.meta?.organizationCutoverRelease),
      "Root alias ownership, redirect or bypass changed.",
    );
    if (microfrontendGroupId === null) {
      check(
        a.microfrontends == null,
        "Unexpected single-project alias microfrontend routing.",
      );
      return null;
    }
    const [app, plugin] = aliasApplications(a);
    check(
      app.fallbackHost === rootFallback &&
        plugin.fallbackHost === childFallback,
      "Unexpected Production microfrontend fallback host.",
    );
    if (host === root.apex || host === root.www || !app.branchAlias) {
      verifyMovingAlias(a);
      const [active, alias] = await Promise.all([
        detail(rootFallback),
        get(`/v4/aliases/${rootFallback}`),
      ]);
      check(
        active.id === d.id &&
          active.target === "production" &&
          alias.alias === rootFallback &&
          alias.projectId === root.project &&
          alias.deploymentId === d.id &&
          !alias.redirect,
        "Root Production fallback disagrees with the alias.",
      );
      verifyMovingAlias(alias);
    } else if (deploymentSelectors.some((key) => key in app || key in plugin)) {
      check(
        app.deploymentId === d.id && plugin.branchAlias,
        "Immutable microfrontend alias does not select its root deployment.",
      );
      if (d.meta?.organizationCutoverMode) {
        check(
          [
            plugin.deploymentId,
            plugin.branchDeploymentId,
            plugin.fallbackDeploymentId,
          ]
            .filter((id) => id !== undefined)
            .every((id) => id === childDeployment) &&
            plugin.fallbackDeploymentId === childDeployment,
          "Release stage points outside the reviewed child deployment.",
        );
      }
    } else {
      check(plugin.branchAlias, "Incomplete microfrontend branch alias.");
      const branch =
        host === app.branchAlias ? d : await detail(app.branchAlias, true);
      const selected = branch ?? (await detail(rootFallback));
      check(
        selected.id === d.id && selected.target === "production",
        "Microfrontend branch alias selects a different root deployment.",
      );
    }
    return [app, plugin];
  }
  async function verifyDevAlias(d) {
    const alias = await get(`/v4/aliases/${root.dev}`);
    const [host, plugin] = aliasApplications(alias);
    const branch = "lets-assist-git-development-lets-assist-team.vercel.app";
    check(
      alias.alias === root.dev &&
        alias.projectId === root.project &&
        alias.deploymentId === d.id &&
        !alias.redirect &&
        isDeepStrictEqual(host, {
          projectId: root.project,
          fallbackHost: root.dev,
          branchAlias: branch,
        }) &&
        isDeepStrictEqual(plugin, {
          projectId: child.projectId,
          fallbackHost:
            "lets-assist-csf-env-preview-lets-assist-team.vercel.app",
          branchAlias:
            "lets-assist-csf-git-development-lets-assist-team.vercel.app",
        }),
      "Development microfrontend alias differs from the reviewed preview routing.",
    );
    const selected = await detail(branch);
    check(
      selected.id === d.id &&
        selected.target !== "production" &&
        selected.readyState === "READY",
      "The Development microfrontend branch points to a different deployment.",
    );
  }
  async function publicRoutes() {
    const rows = await pages(
      `/v9/projects/${root.project}/domains`,
      "domains",
      {},
    );
    const domains = new Map();
    for (const row of rows) {
      check(
        safeHost(row.name) &&
          row.projectId === root.project &&
          row.verified === true &&
          !domains.has(row.name),
        "Unexpected custom domain, unverified binding or duplicate project domain.",
      );
      domains.set(row.name, row);
    }
    const apex = domains.get(root.apex),
      www = domains.get(root.www),
      dev = domains.get(root.dev);
    check(
      apex &&
        !apex.redirect &&
        !apex.gitBranch &&
        !apex.customEnvironmentId &&
        www &&
        !www.gitBranch &&
        !www.customEnvironmentId &&
        (!www.redirect || www.redirect === root.apex) &&
        dev &&
        dev.gitBranch === "development" &&
        !dev.redirect,
      "Production or Development domain configuration changed.",
    );
    const alias = await get(`/v4/aliases/${root.apex}`);
    check(
      alias.projectId === root.project &&
        alias.alias === root.apex &&
        deploymentId(alias.deploymentId) &&
        !alias.redirect,
      "The public apex does not have a unique root deployment.",
    );
    if (microfrontendGroupId) verifyMovingAlias(alias);
    else
      check(
        alias.microfrontends == null,
        "Unexpected public apex microfrontend routing.",
      );
    const [d, devDeployment] = await Promise.all([
      detail(alias.deploymentId),
      detail(root.dev),
    ]);
    check(
      d.target === "production" &&
        d.readyState === "READY" &&
        devDeployment.target !== "production",
      "Public routing is unhealthy or Development is serving Production.",
    );
    if (microfrontendGroupId) await verifyDevAlias(devDeployment);
    if (!www.redirect) {
      const aliasWww = await get(`/v4/aliases/${root.www}`);
      check(
        aliasWww.alias === root.www &&
          aliasWww.projectId === root.project &&
          aliasWww.deploymentId === d.id &&
          !aliasWww.redirect,
        "The www alias differs from the apex.",
      );
      if (microfrontendGroupId) verifyMovingAlias(aliasWww);
      else
        check(
          aliasWww.microfrontends == null,
          "Unexpected www microfrontend routing.",
        );
    }
    return {
      d,
      wwwRedirect: www.redirect ?? null,
      wwwCode: www.redirectStatusCode,
      aliasUpdatedAt: alias.updatedAt ?? alias.createdAt ?? alias.created,
      devId: devDeployment.id,
    };
  }
  // Resolve the exact hostname with the authenticated provider immediately
  // before sending the root bypass. Redirects never carry the secret.
  async function http(
    host,
    id,
    {
      path = "/api/health",
      headers = {},
      authenticated = false,
      slot = 0,
    } = {},
  ) {
    check(
      host !== root.dev && safeHost(host) && deploymentId(id),
      "Invalid HTTP evidence target.",
    );
    check(
      !authenticated || activeSlots.includes(slot),
      "Unverified root HTTP protection credential.",
    );
    const target = await detail(host);
    check(
      target.id === id && target.target === "production",
      "HTTP target moved before the probe.",
    );
    await verifyHostAlias(host, target);
    return fetchHealth(host, path, {
      ...headers,
      ...(authenticated
        ? { "x-vercel-protection-bypass": configured[slot] }
        : {}),
    });
  }
  async function fetchHealth(host, path, headers) {
    const origin = `https://${host}`;
    const url = new URL(path, origin);
    check(
      url.origin === origin &&
        !url.username &&
        !url.password &&
        url.pathname === "/api/health",
      "Invalid root health probe URL.",
    );
    try {
      return await fetcher(url, {
        method: "GET",
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
        headers: {
          "Cache-Control": "no-cache",
          ...headers,
        },
      });
    } catch {
      throw new ReleaseCheckError("Root HTTP evidence request failed.");
    }
  }
  // Public probes carry no credentials. Check the provider binding at both
  // ends of the batch and verify each individual response in the caller.
  async function publicPins(expectedId, verifyResponses) {
    async function verifyApex() {
      const current = await detail(root.apex);
      check(
        current.target === "production" && current.id === expectedId,
        "Public apex changed during the pin checks.",
      );
      await verifyHostAlias(root.apex, current);
    }
    await verifyApex();
    await verifyResponses(({ path = "/api/health", headers }) =>
      fetchHealth(root.apex, path, headers),
    );
    await verifyApex();
  }
  // A project-verified redirect is tested without credentials, even when the
  // redirect domain has no deployment of its own.
  async function wwwRedirect(code) {
    const r = await fetcher(`https://${root.www}/api/health`, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    await r.body?.cancel();
    check(
      [301, 302, 307, 308].includes(r.status) &&
        r.status === code &&
        r.headers.get("location") === `https://${root.apex}/api/health`,
      "The www redirect did not preserve the public health origin and path.",
    );
  }
  return {
    request,
    get,
    pages,
    binding,
    detail,
    list,
    verifyHostAlias,
    publicRoutes,
    proofAccess: () => [
      {},
      ...activeSlots.map((slot) => ({ authenticated: true, slot })),
    ],
    http,
    publicPins,
    wwwRedirect,
  };
}
