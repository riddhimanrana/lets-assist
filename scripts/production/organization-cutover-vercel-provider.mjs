import { ReleaseCheckError } from "./app-release-checks.mjs";

export const root = Object.freeze({
  project: "prj_XUDpEktrouxF4dc2VGMegoL00dlE",
  team: "team_CjhwP5Wl7iAhbDrSFJRFxJjE",
  repo: "713042374",
  apex: "lets-assist.com",
  www: "www.lets-assist.com",
  dev: "dev.lets-assist.com",
  predecessorSha: "cc209a4d9b47513f8189a83390f3cd6e97f488cf",
});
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

// On protected generated domains the edge can redirect an anonymous request
// to Vercel SSO before applying WAF. Never follow or retain the nonce.
export function isAnonymousSsoChallenge(response, host, ssoType, immutable) {
  if (
    response.status !== 302 ||
    !response.headers.get("x-vercel-id") ||
    !generated(host) ||
    !(
      ssoType === "all" ||
      ssoType === "all_except_custom_domains" ||
      (ssoType === "prod_deployment_urls_and_all_previews" && immutable)
    )
  )
    return false;
  let destination;
  try {
    destination = new URL(response.headers.get("location"));
  } catch {
    return false;
  }
  const params = destination.searchParams;
  return (
    destination.origin === "https://vercel.com" &&
    !destination.username &&
    !destination.password &&
    !destination.hash &&
    destination.pathname === "/sso-api" &&
    params.size === 2 &&
    params.get("url") === `https://${host}/api/health` &&
    !!params.get("nonce")
  );
}

export function vercelProvider(env, fetcher) {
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
  async function request(path, params = {}, options = {}) {
    const url = new URL(path, "https://api.vercel.com");
    check(url.origin === "https://api.vercel.com", "Invalid provider origin.");
    url.search = new URLSearchParams({ ...params, teamId: root.team });
    const { method = "GET", body, allowMissing = false } = options;
    let res;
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
    if (allowMissing && res.status === 404) return null;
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
    check(
      !p.microfrontends?.enabled,
      "Microfrontend routing requires separate verification.",
    );
    check(
      Number.isFinite(project.date),
      "Vercel omitted the authenticated observation time.",
    );
    return { project: p, date: project.date };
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
        generated(d.url) &&
        !d.microfrontends,
      "Deployment lookup does not establish root project ownership.",
    );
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
        !alias.redirect &&
        !alias.microfrontends,
      "The public apex does not have a unique root deployment.",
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
    if (!www.redirect) {
      const aliasWww = await get(`/v4/aliases/${root.www}`);
      check(
        aliasWww.alias === root.www &&
          aliasWww.projectId === root.project &&
          aliasWww.deploymentId === d.id &&
          !aliasWww.redirect &&
          !aliasWww.microfrontends,
        "The www alias differs from the apex.",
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
    const origin = `https://${host}`;
    const url = new URL(path, origin);
    check(
      url.origin === origin &&
        !url.username &&
        !url.password &&
        url.pathname === "/api/health",
      "Invalid root health probe URL.",
    );
    const target = await detail(host);
    check(
      target.id === id && target.target === "production",
      "HTTP target moved before the probe.",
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
          ...(authenticated
            ? { "x-vercel-protection-bypass": configured[slot] }
            : {}),
        },
      });
    } catch {
      throw new ReleaseCheckError("Root HTTP evidence request failed.");
    }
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
    publicRoutes,
    proofAccess: () => [
      {},
      ...activeSlots.map((slot) => ({ authenticated: true, slot })),
    ],
    http,
    wwwRedirect,
  };
}
