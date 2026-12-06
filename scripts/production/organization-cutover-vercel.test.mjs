import assert from "node:assert/strict";
import test from "node:test";
import committedRouting from "../../microfrontends.json" with { type: "json" };
import targets from "../../lib/plugins/application-deployment-targets.json" with { type: "json" };
import { createOrganizationHosting } from "./organization-cutover-vercel.mjs";
import {
  root,
  rootAliasGrantsAllowed,
  vercelProvider,
} from "./organization-cutover-vercel-provider.mjs";

const date = Date.UTC(2026, 11, 5, 18);
const child = targets["dvhs-csf"];
const childId = "dpl_FQY8bdXyycMxBoLi5eRY5i8Tj2AC";
const childRoute =
  "/organization/:organizationId/plugins/dvhs-csf/access-proof";
const rootFallback = "lets-assist-prod-lets-assist-team.vercel.app";
const childFallback = "lets-assist-csf-prod-lets-assist-team.vercel.app";
function aliasMfe(id) {
  const host = { projectId: root.project, fallbackHost: rootFallback };
  const plugin = { projectId: child.projectId, fallbackHost: childFallback };
  if (id) {
    Object.assign(host, {
      branchAlias: "lets-assist-git-main-lets-assist-team.vercel.app",
      deploymentId: id,
      branchDeploymentId: id,
      fallbackDeploymentId: "dpl_old25",
    });
    Object.assign(plugin, {
      branchAlias: "lets-assist-csf-git-main-lets-assist-team.vercel.app",
      fallbackDeploymentId: childId,
    });
  }
  return {
    defaultApp: { projectId: root.project },
    applications: [plugin, host],
  };
}
function devAliasMfe() {
  const mfe = aliasMfe();
  Object.assign(mfe.applications[0], {
    branchAlias: "lets-assist-csf-git-development-lets-assist-team.vercel.app",
    fallbackHost: "lets-assist-csf-env-preview-lets-assist-team.vercel.app",
  });
  Object.assign(mfe.applications[1], {
    branchAlias: "lets-assist-git-development-lets-assist-team.vercel.app",
    fallbackHost: root.dev,
  });
  return mfe;
}
function providerConfig() {
  const config = structuredClone(committedRouting);
  config.applications["lets-assist"].projectId = root.project;
  config.applications[child.projectName].projectId = child.projectId;
  return config;
}
const config = {
  source: "a".repeat(40),
  accepted: "b".repeat(40),
  releaseId: "c".repeat(64),
  previousDeployment: "dpl_old1",
  run: "42",
  mode: "release",
};
const env = {
  VERCEL_TOKEN: "fixture-only-token",
  VERCEL_AUTOMATION_BYPASS_SECRET: "fixture-only-bypass",
  VERCEL_ROOT_PROJECT_ID: root.project,
  VERCEL_TEAM_ID: root.team,
  EXPECTED_GITHUB_REPOSITORY_ID: root.repo,
};
function response(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: {
      date: new Date(date).toUTCString(),
      "x-vercel-id": "fixture-id",
      ...headers,
    },
  });
}
function makeDeployment(id, createdAt, source) {
  return {
    id,
    uid: id,
    url: `app-${id.slice(4)}.vercel.app`,
    createdAt,
    ownerId: root.team,
    projectId: root.project,
    target: "production",
    plan: "pro",
    readyState: "READY",
    microfrontends: {
      isDefaultApp: true,
      defaultAppProjectName: "lets-assist",
      defaultRoute: "/",
      groupIds: [root.group],
      mfeConfigUploadState: "success",
    },
    gitSource: { type: "github", sha: source, repoId: root.repo },
    meta: {},
    alias: [],
  };
}

function fixture(extraBypass) {
  const credentials = { ...env, VERCEL_BYPASS_SECRET: extraBypass };
  const old = Array.from({ length: 25 }, (_, i) =>
    makeDeployment(
      `dpl_old${i + 1}`,
      date - (i + 1) * 86400_000,
      root.predecessorSha,
    ),
  );
  const dev = {
    ...makeDeployment("dpl_dev", date - 5000, "e".repeat(40)),
    target: null,
  };
  const makeAlias = (alias, id) => ({
    alias,
    projectId: root.project,
    deploymentId: id,
    microfrontends:
      alias === root.dev
        ? devAliasMfe()
        : aliasMfe([root.apex, root.www].includes(alias) ? undefined : id),
    createdAt: date - 86400_000,
    updatedAt: date,
  });
  const legacyAlias = "old-alternate.vercel.app",
    hidden = "old-generated.vercel.app";
  old[8].automaticAliases = [hidden];
  const state = {
    d: [...old, dev],
    hosts: { [hidden]: old[8].id },
    aliases: [
      makeAlias(root.apex, old[0].id),
      makeAlias(root.dev, dev.id),
      makeAlias(legacyAlias, old[11].id),
    ],
    wwwRedirect: root.apex,
    sys: [],
    teamPlan: "pro",
    db: "clean-740",
    dates: [],
    writes: [],
    requests: [],
    http: [],
    active: {
      id: "config5",
      version: 5,
      projectKey: root.project,
      ownerId: root.team,
      updatedAt: new Date(date - 60_000).toISOString(),
      firewallEnabled: true,
      ips: [],
      rules: [
        {
          name: "ordinary log",
          id: "rule-old",
          active: true,
          action: { mitigate: { action: "log" } },
        },
      ],
    },
    draft: null,
    project: {
      id: root.project,
      name: "lets-assist",
      accountId: root.team,
      microfrontends: {
        enabled: true,
        groupIds: [root.group],
        isDefaultApp: true,
        defaultRoute: "/",
      },
      autoExposeSystemEnvs: true,
      skewProtectionMaxAge: 600,
      link: { repoId: root.repo, type: "github", productionBranch: "main" },
      protectionBypass: {
        [env.VERCEL_AUTOMATION_BYPASS_SECRET]: { scope: "automation-bypass" },
      },
    },
    groupConfig: providerConfig(),
    deploymentConfigs: new Map(),
    childProject: {
      id: child.projectId,
      name: child.projectName,
      accountId: root.team,
      microfrontends: {
        enabled: true,
        groupIds: [root.group],
        isDefaultApp: false,
        defaultRoute: childRoute,
      },
    },
    child: {
      id: childId,
      uid: childId,
      url: "csf-fixture-immutable.vercel.app",
      projectId: child.projectId,
      ownerId: root.team,
      name: child.projectName,
      target: "production",
      readyState: "READY",
      microfrontends: {
        groupIds: [root.group],
        isDefaultApp: false,
        defaultAppProjectName: "lets-assist",
        defaultRoute: childRoute,
      },
      meta: {
        githubCommitSha: "f742c18df694e4c9e77ea68e2ea9eddc96556c01",
        pluginKey: "dvhs-csf",
        pluginVersion: "1.2.31",
        releaseTag: "dvhs-csf/v1.2.31",
      },
    },
  };
  function childAlias(host, immutable) {
    const mfe = aliasMfe();
    if (immutable) {
      mfe.applications[0].deploymentId = childId;
      mfe.applications[1].fallbackDeploymentId =
        state.childRootSnapshot ?? "dpl_deleted";
    }
    return {
      alias: host,
      projectId: child.projectId,
      deploymentId: childId,
      microfrontends: mfe,
    };
  }
  function resolve(h) {
    if (h === "lets-assist-git-development-lets-assist-team.vercel.app")
      return dev;
    if (h === rootFallback) return resolve(root.apex);
    if ([childFallback, state.child.url, childId].includes(h))
      return state.child;
    const id =
      state.aliases.find((a) => a.alias === h)?.deploymentId ??
      state.hosts[h] ??
      h;
    return state.d.find((d) => d.id === id || d.url === h);
  }
  function page(u, key, rows) {
    const cursor = u.searchParams.get("until");
    const offset = cursor ? 100000 - Number(cursor) : 0;
    const chunk = rows.slice(offset, offset + 7);
    const next =
      offset + chunk.length < rows.length
        ? 100000 - offset - chunk.length
        : null;
    return response({
      [key]: chunk,
      pagination: { count: chunk.length, next, prev: null },
    });
  }
  async function fetcher(input, opt) {
    const u = new URL(input),
      method = opt.method ?? "GET";
    if (u.hostname !== "api.vercel.com") {
      if (u.hostname === state.child.url) {
        assert.equal(opt.headers?.Authorization, undefined);
        assert.equal(opt.headers?.["x-vercel-protection-bypass"], undefined);
        const hostCovered = state.active.rules.some((rule) =>
          rule.conditionGroup?.some((g) =>
            g.conditions[0].value.includes(u.hostname),
          ),
        );
        if (
          hostCovered &&
          (method !== "GET" || u.pathname === "/vc-ap-5431dc/")
        )
          return response({}, 403, { "x-vercel-mitigated": "deny" });
        return response({
          application: "dvhs-csf",
          runtimeProfile: "application",
        });
      }
      assert.equal(method, "GET");
      assert.equal(opt.redirect, "manual");
      assert.equal(opt.headers?.Authorization, undefined);
      const bypass = opt.headers?.["x-vercel-protection-bypass"];
      state.http.push({
        host: u.hostname,
        bypass: !!bypass,
        pin:
          u.searchParams.get("dpl") ||
          opt.headers?.["x-deployment-id"] ||
          opt.headers?.cookie?.replace("__vdpl=", ""),
        second: !!extraBypass && bypass === extraBypass,
      });
      if (u.hostname === root.www && state.wwwRedirect) {
        assert.equal(bypass, undefined);
        return response(null, 308, {
          location: `https://${state.wwwRedirect}/api/health`,
        });
      }
      const d = resolve(u.hostname);
      if (!d && state.aliases.some((a) => a.alias === u.hostname)) {
        assert.equal(bypass, undefined);
        return response({}, 404, { "x-vercel-error": "DEPLOYMENT_NOT_FOUND" });
      }
      assert.ok(d && d.target === "production");
      if (bypass)
        assert.ok(
          [env.VERCEL_AUTOMATION_BYPASS_SECRET, extraBypass].includes(bypass),
        );
      const blocked = state.active.rules.some(
        (rule) =>
          rule.active &&
          rule.action?.mitigate?.action === "deny" &&
          rule.conditionGroup.some((g) =>
            g.conditions[0].value.includes(u.hostname),
          ),
      );
      if (
        blocked &&
        state.ssoChallenge &&
        (!bypass || state.challengeAuthenticated)
      ) {
        const location = new URL("https://vercel.com/sso-api");
        location.searchParams.set("url", u.href);
        location.searchParams.set("nonce", "fixture");
        return response({}, 302, { location: location.href });
      }
      if (blocked && !(state.leakBypass && bypass))
        return response({}, 403, { "x-vercel-mitigated": "deny" });
      if (
        state.stalePin &&
        (u.searchParams.get("dpl") ||
          opt.headers.cookie ||
          opt.headers["x-deployment-id"])
      )
        return response({ status: "ok", mode: "default" });
      const mode = d.meta.organizationCutoverMode;
      return response({
        status: "ok",
        mode: "default",
        ...(mode
          ? {
              enrollmentMode: state.badMode ?? mode,
              deploymentId: d.id,
              source: d.gitSource.sha,
            }
          : {}),
      });
    }
    assert.equal(opt.redirect, "error");
    assert.equal(opt.headers.Authorization, `Bearer ${env.VERCEL_TOKEN}`);
    assert.equal(opt.headers["x-vercel-protection-bypass"], undefined);
    assert.equal(u.searchParams.get("teamId"), root.team);
    const p = u.pathname;
    state.requests.push({ p, method });
    if (method !== "GET") {
      const body = opt.body && JSON.parse(opt.body);
      state.writes.push({ p, method, body });
      state.onWrite?.(p);
      if (p === "/v13/deployments") {
        const mode = body.meta.organizationCutoverMode;
        const attempts = state.d.filter(
          (d) => d.meta.organizationCutoverMode === mode,
        ).length;
        const d = {
          ...makeDeployment(
            `dpl_${mode}${attempts || ""}`,
            date -
              (body.meta.organizationCutoverMode === "paused" ? 8000 : 4000),
            body.gitSource.sha,
          ),
          meta: body.meta,
          autoAssignCustomDomains: body.autoAssignCustomDomains,
        };
        if (state.failStage === mode) {
          d.readyState = state.failureState ?? "ERROR";
          d.aliasAssigned = false;
          if (d.readyState === "ERROR") {
            d.aliasAssignedAt = false;
            d.readySubstate = "STAGED";
          }
        }
        state.d.push(d);
      } else if (p.includes("/promote/")) {
        const id = p.split("/").at(-1),
          a = state.aliases.find((a) => a.alias === root.apex);
        state.project.lastAliasRequest = {
          type: "promote",
          jobStatus: "succeeded",
          fromDeploymentId: a.deploymentId,
          toDeploymentId: id,
        };
        a.deploymentId = state.competitor ?? id;
        if (!state.wwwRedirect)
          state.aliases.find((a) => a.alias === root.www).deploymentId =
            a.deploymentId;
      } else if (p.endsWith("/config") && method === "PATCH") {
        assert.equal(body.action, "rules.insert");
        state.draft = {
          ...structuredClone(state.active),
          id: "config6",
          version: 6,
          rules: [
            ...state.active.rules,
            {
              ...body.value,
              id: "release-owned",
              valid: true,
              validationErrors: [],
            },
          ],
        };
        if (state.unrelatedDraftChange)
          state.draft.ips.push({ action: "deny" });
      } else if (p.endsWith("/activate")) {
        state.active = state.draft;
        state.draft = null;
      } else assert.fail(`unexpected write ${p}`);
      if (state.lostResponse) throw Error("synthetic lost response");
      return response({});
    }
    if (p === `/v2/teams/${root.team}`)
      return response({ id: root.team, billing: { plan: state.teamPlan } });
    if (p === `/v9/projects/${root.project}`)
      return response({
        ...state.project,
        lastAliasRequest:
          u.searchParams.get("rollbackInfo") === "true"
            ? (state.project.lastAliasRequest ?? null)
            : null,
      });
    if (p === `/v9/projects/${child.projectId}`)
      return response(state.childProject);
    if (p.includes("/rolling-release"))
      return response({ rollingRelease: null });
    if (p === `/v1/microfrontends/groups/${root.group}/projects`)
      return response({
        projects: state.members ?? [state.project, state.childProject],
      });
    if (
      p === `/v1/microfrontends/projects/${root.project}/production-mfe-config`
    )
      return response({ config: state.groupConfig });
    if (p.startsWith("/v1/microfrontends/") && p.endsWith("/config"))
      return response({
        config:
          state.deploymentConfigs.get(p.split("/")[3]) ?? providerConfig(),
      });
    if (p.endsWith("/domains"))
      return page(
        u,
        "domains",
        [root.apex, root.www, root.dev].map((name) => ({
          name,
          projectId: root.project,
          verified: true,
          gitBranch: name === root.dev ? "development" : null,
          redirect: name === root.www ? state.wwwRedirect : null,
          redirectStatusCode: name === root.www ? 308 : null,
        })),
      );
    if (u.searchParams.get("projectId") === child.projectId) {
      if (p === "/v7/deployments") return page(u, "deployments", [state.child]);
      if (p === "/v4/aliases")
        return page(u, "aliases", [
          childAlias(state.child.url, true),
          childAlias(childFallback, false),
        ]);
    }
    if (p === "/v7/deployments")
      return page(
        u,
        "deployments",
        state.d
          .filter(
            (d) =>
              d.target === "production" &&
              (!u.searchParams.get("sha") ||
                d.gitSource.sha === u.searchParams.get("sha")),
          )
          .map((d) => ({
            ...d,
            meta: state.omitListMeta ? undefined : d.meta,
          })),
      );
    if (p === "/v4/aliases") return page(u, "aliases", state.aliases);
    if (p.startsWith("/v4/aliases/")) {
      const host = p.split("/").at(-1);
      if (host === state.child.url) return response(childAlias(host, true));
      if (state.aliasOverride?.alias === host)
        return response(state.aliasOverride);
      const alias = state.aliases.find((a) => a.alias === host);
      if (alias) return response(alias);
      const d = resolve(host);
      if (host === rootFallback || host === childFallback)
        return response({
          alias: host,
          deploymentId: d.id,
          projectId: d.projectId,
          microfrontends: aliasMfe(),
        });
      return d ? response(makeAlias(host, d.id)) : response({}, 404);
    }
    if (p.startsWith("/v13/deployments/")) {
      const d = resolve(p.split("/").at(-1));
      return d ? response(d) : response({}, 404);
    }
    if (p.startsWith("/v2/deployments/"))
      return response({
        aliases: state.aliases.filter(
          (a) => a.deploymentId === p.split("/")[3],
        ),
      });
    if (p.endsWith("/firewall/config"))
      return response({
        active: state.active,
        draft: state.draft,
        versions: [],
      });
    if (p.endsWith("/config/active")) return response(state.active);
    if (p.endsWith("/firewall/bypass")) return response({ result: state.sys });
    assert.fail(`unexpected request ${p}`);
  }
  function hosting(options = {}, run = config.run) {
    return createOrganizationHosting({ ...config, run }, credentials, {
      fetcher,
      pause: async () => {},
      verifyRoutingFreeze: async () => {
        state.freeze?.();
      },
      verifyDbOpen: async () => ({
        state: state.db,
        releaseId: config.releaseId,
      }),
      ...options,
    });
  }
  const api = hosting();
  const hold = async () => api.hold(await api.current());
  return { state, api, hold, hosting, old, legacyAlias, hidden };
}

test("25 legacy deployments, alternate hosts and skew pins retire under one exact scoped WAF rule across a two-stage release", async () => {
  const { state, api, hold, hosting, old, legacyAlias, hidden } = fixture();
  state.aliases.find((a) => a.alias === legacyAlias).protectionBypass = {
    fictional: { scope: "shareable-link" },
  };
  state.lostResponse = true;
  state.omitListMeta = true;
  const held = await hold();
  assert.deepEqual(held, { id: "dpl_paused", kind: "held" });
  const proof = await api.retire(held);
  assert.equal(proof.count, 25);
  assert.equal(proof.hosts, 27);
  assert.equal(proof.legacyDeploymentIds.length, 25);
  const pins = state.http.filter((r) => r.host === root.apex && r.pin);
  assert.equal(pins.length, old.length * 3);
  for (const { id } of old)
    assert.equal(pins.filter((r) => !r.bypass && r.pin === id).length, 3);
  assert.equal(proof.maxInvocationSeconds, 1800);
  assert.equal(proof.cutoffAt, new Date(date + 1000).toISOString());
  assert.ok(state.requests.filter((r) => r.p === "/v7/deployments").length > 4);
  const deny = state.active.rules.find((r) => r.id === proof.ruleId);
  const blocked = deny.conditionGroup.flatMap((g) => g.conditions[0].value);
  assert.deepEqual(
    new Set(blocked),
    new Set([...old.map((d) => d.url), legacyAlias, hidden]),
  );
  assert.equal(state.active.rules[0].id, "rule-old");
  for (const h of blocked)
    assert.ok(state.http.some((r) => r.host === h && r.bypass));
  assert.equal(
    state.http.some((r) => r.host === root.dev),
    false,
  );
  await hosting().verifyRetired(held, proof);
  await assert.rejects(api.open(held), /reopened 741/);
  assert.equal(
    state.writes.filter((w) => w.p === "/v13/deployments").length,
    1,
  );
  state.db = "reopened-741";
  const opened = await api.open(held);
  assert.equal(opened.kind, "open");
  await hosting().verifyRetired();
  assert.equal(state.writes.filter((w) => w.p.endsWith("/config")).length, 1);
  const stages = state.writes
    .filter((w) => w.p === "/v13/deployments")
    .map((w) => w.body);
  assert.equal(stages.length, 2);
  for (const [i, b] of stages.entries()) {
    const mode = ["paused", "open"][i];
    assert.equal(b.env.ORGANIZATION_ENROLLMENT_MODE, mode);
    assert.deepEqual(b.env, b.build.env);
    assert.equal(b.gitSource.sha, config.source);
    assert.equal(b.autoAssignCustomDomains, false);
    assert.equal(b.meta.organizationCutoverRelease, config.releaseId);
  }
});

test("the group must contain exactly the reviewed root and child projects", async () => {
  for (const drift of [
    (s) => {
      s.project.microfrontends.enabled = false;
    },
    (s) => {
      s.project.microfrontends.groupIds.push("mfe_other");
    },
    (s) => {
      s.project.microfrontends.isDefaultApp = false;
    },
    (s) => {
      s.childProject.accountId = "team_other";
    },
    (s) => {
      s.childProject.id = "prj_other";
    },
    (s) => {
      s.childProject.microfrontends.isDefaultApp = true;
    },
    (s) => {
      s.members = [s.project, s.childProject, s.childProject];
    },
  ]) {
    const { state, api } = fixture();
    drift(state);
    await assert.rejects(api.current(), /microfrontend/);
    assert.equal(state.writes.length, 0);
    assert.equal(state.http.length, 0);
  }
});

test("Production and immutable deployment configs must keep enrollment and root health on the default app", async () => {
  for (const drift of [
    (c) => {
      c.applications[child.projectName].routing[0].paths.push(
        "/organization/:path*",
      );
    },
    (c) => {
      c.applications[child.projectName].routing[0].paths = ["/api/:path*"];
    },
    (c) => {
      c.options.disableOverrides = false;
    },
    (c) => {
      c.applications[child.projectName].assetPrefix = "api";
    },
    (c) => {
      c.applications[child.projectName].projectId = root.project;
    },
  ]) {
    const { state, api } = fixture();
    drift(state.groupConfig);
    await assert.rejects(api.current(), /microfrontend routing/);
    state.deploymentConfigs.set(config.previousDeployment, state.groupConfig);
    state.groupConfig = providerConfig();
    await assert.rejects(api.current(), /microfrontend routing/);
    assert.equal(state.writes.length, 0);
    assert.equal(state.http.length, 0);
  }
});

test("the root alias, active fallback and child identity must agree before probing any origin", async () => {
  for (const drift of [
    (s) => {
      s.aliases[0].microfrontends.defaultApp.projectId = child.projectId;
    },
    (s) => {
      s.aliases[0].microfrontends.applications[0].fallbackHost = rootFallback;
    },
    (s) => {
      s.aliases[0].microfrontends.applications[1].deploymentId = "dpl_old2";
    },
    (s) => {
      s.aliases[1].microfrontends.applications[1].fallbackHost = rootFallback;
    },
    (s) => {
      s.child.id = "dpl_another";
    },
    (s) => {
      s.child.meta.githubCommitSha = config.source;
    },
    (s) => {
      s.d[0].microfrontends.mfeConfigUploadState = "waiting_on_build";
    },
  ]) {
    const { state, api } = fixture();
    drift(state);
    await assert.rejects(
      api.current(),
      /microfrontend|fallback|child deployment/,
    );
    assert.equal(state.writes.length, 0);
    assert.equal(state.http.length, 0);
  }
});

test("a historical child snapshot on a denied root host is bound into the retirement proof", async () => {
  const { state, api, hold, legacyAlias } = fixture();
  const snapshot = state.aliases.find((a) => a.alias === legacyAlias);
  snapshot.microfrontends.applications[0].fallbackDeploymentId = "dpl_archived";
  const held = await hold();
  const proof = await api.retire(held);
  snapshot.microfrontends.applications[0].fallbackDeploymentId = "dpl_changed";
  await assert.rejects(api.verifyRetired(held, proof), /drift|changed/i);
  assert.equal(
    state.http.some((r) => r.host === childFallback),
    false,
  );
});

test("stage promotion requires the reviewed child and the exact immutable root config", async () => {
  for (const change of ["child", "routes"]) {
    const { state, hold } = fixture();
    if (change === "child") {
      state.aliasOverride = {
        alias: "app-paused.vercel.app",
        projectId: root.project,
        deploymentId: "dpl_paused",
        microfrontends: aliasMfe("dpl_paused"),
      };
      state.aliasOverride.microfrontends.applications[0].fallbackDeploymentId =
        "dpl_other";
    } else {
      const changed = providerConfig();
      changed.applications[child.projectName].routing[0].paths.push("/:path*");
      state.deploymentConfigs.set("dpl_paused", changed);
    }
    await assert.rejects(hold(), /child deployment|microfrontend routing/);
    assert.equal(
      state.writes.filter((w) => w.p.includes("/promote/")).length,
      0,
    );
    assert.equal(
      state.http.some((r) => r.bypass),
      false,
    );
  }
});

test("retirement reconciles branch, snapshot and project-list routing before writing the firewall", async () => {
  for (const drift of [
    (a) => {
      a.microfrontends.applications[1].deploymentId = "dpl_old2";
    },
    (a) => {
      a.microfrontends.applications[0].unexpectedSelector = "unreviewed";
    },
    (a) => {
      a.microfrontends.applications[0].fallbackDeploymentId = "dpl_changed";
    },
    (a) => {
      a.microfrontends = devAliasMfe();
      a.microfrontends.applications[0].fallbackHost = childFallback;
      a.microfrontends.applications[1].fallbackHost = rootFallback;
    },
  ]) {
    const { state, api, hold, legacyAlias } = fixture();
    const held = await hold();
    state.aliasOverride = structuredClone(
      state.aliases.find((a) => a.alias === legacyAlias),
    );
    drift(state.aliasOverride);
    await assert.rejects(api.retire(held), /alias|routing|selector/);
    assert.equal(
      state.writes.some((w) => w.method === "PATCH"),
      false,
    );
  }
});

test("a Preview snapshot stays usable when ready and its deleted primary is covered when a legacy fallback remains", async () => {
  for (const stateName of ["READY", "CANCELED", "deleted"]) {
    const { state, api, hold } = fixture();
    const held = await hold();
    const preview = {
      ...makeDeployment("dpl_preview", date - 2000, config.source),
      target: null,
      readyState: stateName,
    };
    if (stateName !== "deleted") state.d.push(preview);
    state.aliases.push({
      alias: "preview-snapshot.vercel.app",
      projectId: root.project,
      deploymentId: preview.id,
      microfrontends: aliasMfe(preview.id),
    });
    if (stateName !== "CANCELED") {
      const proof = await api.retire(held);
      const groups = state.active.rules.find(
        (r) => r.id === proof.ruleId,
      ).conditionGroup;
      assert.equal(
        groups.some((g) =>
          g.conditions[0].value.includes("preview-snapshot.vercel.app"),
        ),
        stateName === "deleted",
      );
      assert.equal(proof.orphanedPreviewHosts, stateName === "deleted" ? 1 : 0);
    } else {
      await assert.rejects(api.retire(held), /unretired microfrontend alias/);
      assert.equal(
        state.writes.some((w) => w.method === "PATCH"),
        false,
      );
    }
  }
});

test("single-project routing requires consistent direct records and detects a mode switch", async () => {
  const { state, api } = fixture();
  delete state.project.microfrontends;
  state.d.forEach((d) => {
    delete d.microfrontends;
  });
  state.aliases.forEach((a) => {
    delete a.microfrontends;
  });
  assert.equal((await api.current()).kind, "predecessor");
  state.project.microfrontends = {
    enabled: true,
    isDefaultApp: true,
    groupIds: [root.group],
    defaultRoute: "/",
  };
  await assert.rejects(api.current(), /mode changed/);
});

test("staging and promotion detect a competing alias without issuing a second POST", async () => {
  const { state, hold } = fixture();
  state.competitor = "dpl_old2";
  await assert.rejects(hold(), /won the alias/);
  assert.equal(state.writes.filter((w) => w.p.includes("/promote/")).length, 1);
});

test("www can serve the release directly; provider and HTTP must agree on the open/held mode", async () => {
  const { state, hold } = fixture();
  state.wwwRedirect = null;
  state.aliases.push({
    alias: root.www,
    projectId: root.project,
    deploymentId: config.previousDeployment,
    microfrontends: aliasMfe(),
  });
  await hold();
  assert.ok(state.http.some((r) => r.host === root.www));
  state.badMode = "open";
  await assert.rejects(hold(), /Health enrollment/);
});

test("a ready stage is reused after a lost invocation across different runs with the same immutable release", async () => {
  const f = fixture();
  f.state.omitListMeta = true;
  f.state.freeze = () => {
    if (f.state.d.some((d) => d.id === "dpl_paused"))
      throw Error("freeze expired");
  };
  await assert.rejects(f.hold(), /freeze expired/);
  delete f.state.freeze;
  const next = f.hosting();
  await next.hold(await next.current());
  assert.equal(
    f.state.writes.filter((w) => w.p === "/v13/deployments").length,
    1,
  );
});

test("a competing alias promotion or rollback stops the cutover before staging", async () => {
  for (const type of ["promote", "rollback"]) {
    const f = fixture();
    f.state.project.lastAliasRequest = {
      type,
      jobStatus: "pending",
      fromDeploymentId: "dpl_old1",
      toDeploymentId: "dpl_old2",
    };
    await assert.rejects(f.hold(), /alias operation is outstanding/);
    assert.equal(f.state.writes.length, 0);
  }
});

test("a competing nonterminal Production build, unknown bypass or alien Git origin stops before staging", async () => {
  for (const mutate of [
    (f) => {
      f.old[10].readyState = "QUEUED";
    },
    (f) => {
      f.state.project.protectionBypass.second = { scope: "automation-bypass" };
    },
    (f) => {
      f.old[0].gitSource.repoId = "999";
    },
  ]) {
    const f = fixture();
    mutate(f);
    await assert.rejects(f.hold());
    assert.equal(f.state.writes.length, 0);
  }
});

test("the credential mismatch reports only counts and the primary match", async () => {
  const f = fixture();
  f.state.project.protectionBypass = {
    "unconfigured-fixture": { scope: "automation-bypass" },
    "integration-fixture": { scope: "integration-automation-bypass" },
    "unknown-fixture": { scope: "unrecognized-fixture-scope" },
  };
  await assert.rejects(f.hold(), {
    message:
      "Vercel project credential inventory mismatch (primary matched: false, configured matches: 0, automation grants: 1, integration grants: 1, other grants: 1).",
  });
  assert.equal(f.state.writes.length, 0);
});

test("unreviewed legacy hosts, skew age, unsafe firewall ordering and unfinished unrelated drafts stop retirement", async () => {
  for (const mutate of [
    (f) =>
      f.state.aliases.push({
        alias: "unreviewed.example",
        projectId: root.project,
        deploymentId: f.old[2].id,
      }),
    (f) => {
      f.old[2].createdAt = date - 6000;
    },
    (f) => {
      f.state.project.skewProtectionMaxAge = 0;
    },
    (f) => {
      f.state.teamPlan = "enterprise";
    },
    (f) => {
      f.old[12].services = [{}];
    },
    (f) => {
      f.state.active.rules.unshift({
        active: true,
        name: "bypass",
        action: { mitigate: { action: "bypass" } },
      });
    },
    (f) => {
      f.state.draft = { ...f.state.active, version: 6 };
    },
    (f) => {
      f.state.sys = [{ Action: "bypass" }];
    },
  ]) {
    const f = fixture(),
      held = await f.hold();
    mutate(f);
    await assert.rejects(f.api.retire(held));
    assert.equal(
      f.state.writes.filter((w) => w.p.includes("/firewall")).length,
      0,
    );
    assert.equal(
      f.state.http.some((r) => r.host === "unreviewed.example"),
      false,
    );
  }
});

test("a root bypass that admits old traffic, stale pinned HTTP response or unexpected draft edit prevents proof", async () => {
  for (const flag of ["leakBypass", "stalePin", "unrelatedDraftChange"]) {
    const f = fixture(),
      held = await f.hold();
    f.state[flag] = true;
    await assert.rejects(f.api.retire(held));
    if (flag === "unrelatedDraftChange")
      assert.equal(
        f.state.writes.filter((w) => w.p.endsWith("/activate")).length,
        0,
      );
  }
});

test("strict per-deployment absolute skew threshold works and the receipt detects drift after a drain", async () => {
  const f = fixture(),
    held = await f.hold();
  delete f.state.project.skewProtectionMaxAge;
  f.state.project.skewProtectionBoundaryAt = date - 8000;
  const proof = await f.api.retire(held);
  f.state.active.version++;
  f.state.active.updatedAt = new Date(date - 20_000).toISOString();
  await assert.rejects(
    f.api.verifyRetired(held, proof),
    /changed during the drain/,
  );
  f.state.active.rules[1].conditionGroup[0].conditions[0].value.push(
    "other.vercel.app",
  );
  await assert.rejects(f.hosting().verifyRetired(held, proof), /drifted/);
});

test("retirement verifies every configured automation credential on each retired host", async () => {
  const other = "second-fictional-credential";
  const f = fixture(other);
  f.state.project.protectionBypass[other] = { scope: "automation-bypass" };
  const held = await f.hold();
  await f.api.retire(held);
  for (const deployment of f.old) {
    assert.ok(
      f.state.http.some(
        (request) => request.host === deployment.url && request.second,
      ),
    );
  }
});

test("a new release dispatch replaces a failed never-served stage once and can reopen enrollment", async () => {
  for (const [mode, failureState] of [
    ["paused", "CANCELED"],
    ["open", "ERROR"],
  ]) {
    const f = fixture();
    let held;
    const invoke = async (api) =>
      mode === "open" ? api.open(held) : api.hold(await api.current());
    if (mode === "open") {
      held = await f.hold();
      await f.api.retire(held);
      f.state.db = "reopened-741";
    }
    f.state.failStage = mode;
    f.state.failureState = failureState;
    await assert.rejects(invoke(f.api), /failed stage/);
    delete f.state.failStage;
    const creations = () =>
      f.state.writes.filter(
        (w) => w.body?.meta?.organizationCutoverMode === mode,
      );
    await assert.rejects(invoke(f.hosting()), /fresh dispatch/);
    assert.equal(creations().length, 1);
    const retry = f.hosting({}, "43");
    const result = await invoke(retry);
    assert.equal(result.id, `dpl_${mode}1`);
    assert.equal(creations().length, 2);
    assert.deepEqual(await retry.current(), result);
    if (mode === "open") await retry.verifyRetired();
  }
});

test("failed stages with serving history or incomplete evidence cannot be replaced", async () => {
  for (const contradict of [
    (_f, d) => {
      delete d.aliasAssigned;
    },
    (_f, d) => {
      d.readySubstate = "PROMOTED";
    },
    (_f, d) => {
      d.aliasAssignedAt = date;
    },
    (_f, d) => {
      d.alias = [root.apex];
    },
    (f, d) => {
      f.state.project.lastAliasRequest = {
        type: "promote",
        toDeploymentId: d.id,
        jobStatus: "failed",
      };
    },
    (f, d) => {
      f.state.aliases.push({
        alias: "former-stage.vercel.app",
        projectId: root.project,
        deploymentId: d.id,
      });
    },
    (_f, d) => {
      delete d.meta.appOnlyReleaseRun;
    },
  ]) {
    const f = fixture();
    f.state.failStage = "paused";
    await assert.rejects(f.hold(), /failed stage/);
    contradict(
      f,
      f.state.d.find((d) => d.id === "dpl_paused"),
    );
    const retry = f.hosting({}, "43");
    await assert.rejects(retry.hold(await retry.current()));
    assert.deepEqual(
      f.state.writes.map((w) => w.p),
      ["/v13/deployments"],
    );
  }
});

test("host prerequisites are read-only and reject a disabled firewall or an unfinished draft", async () => {
  const { hosting, state } = fixture();
  await hosting().preflight();
  state.draft = structuredClone(state.active);
  await assert.rejects(hosting().preflight(), /draft/);
  state.draft = null;
  state.active.firewallEnabled = false;
  await assert.rejects(hosting().preflight(), /WAF/);
  assert.deepEqual(state.writes, []);
});

test("only deployment share links on generated legacy hostnames qualify for retirement", () => {
  const alias = {
    alias: "old-fixture.vercel.app",
    protectionBypass: { fixture: { scope: "shareable-link" } },
  };
  assert.equal(rootAliasGrantsAllowed(alias, true), true);
  assert.equal(rootAliasGrantsAllowed(alias, false), false);
  assert.equal(
    rootAliasGrantsAllowed({ ...alias, alias: root.apex }, true),
    false,
  );
  alias.protectionBypass.fixture.scope = "unreviewed";
  assert.equal(rootAliasGrantsAllowed(alias, true), false);
});

test("a moving Preview with deleted branch and fallback has no routable snapshot", async () => {
  const { state, hosting } = fixture();
  const alias = {
    alias: "stale-fixture.vercel.app",
    projectId: root.project,
    deploymentId: "dpl_gone",
    microfrontends: devAliasMfe(),
  };
  const app = alias.microfrontends.applications.find(
    (entry) => entry.projectId === root.project,
  );
  app.branchAlias = "lets-assist-git-gone-lets-assist-team.vercel.app";
  app.fallbackHost = "lets-assist-env-preview-lets-assist-team.vercel.app";
  state.aliases.push(alias);
  await hosting().preflight();
  assert.deepEqual(state.writes, []);
});

test("the integrated retirement keeps the child reachable after enforcing its scoped rule", async () => {
  const f = fixture();
  f.state.childRootSnapshot = f.old[3].id;
  const held = await f.hold();
  const proof = await f.api.retire(held);
  assert.equal(proof.childHosts, 1);
  assert.equal(proof.hosts, 27);
  await f.api.verifyRetired(held, proof);
});

test("provider throttling observes the reset and retries only reads", async () => {
  const waits = [];
  let calls = 0;
  const api = vercelProvider(
    env,
    async () => {
      calls++;
      if (calls === 1)
        return new Response(null, {
          status: 429,
          headers: { "retry-after": "2" },
        });
      return response({ ok: true });
    },
    async (ms) => waits.push(ms),
  );
  assert.deepEqual(await api.get("/v2/teams/fixture"), { ok: true });
  assert.equal(calls, 2);
  assert.equal(waits.length, 1);
  assert.ok(waits[0] >= 1990 && waits[0] < 2300);
  calls = 0;
  await assert.rejects(
    api.request("/v1/fixture", {}, { method: "PATCH", body: {} }),
    /HTTP 429/,
  );
  assert.equal(calls, 1);
});

test("verified anonymous SSO can precede WAF but all authorized principals must observe WAF denial", async () => {
  const f = fixture("second-fixture");
  f.state.project.protectionBypass["second-fixture"] = {
    scope: "automation-bypass",
  };
  f.state.project.ssoProtection = {
    deploymentType: "all_except_custom_domains",
  };
  f.state.ssoChallenge = true;
  const held = await f.hold();
  const proof = await f.api.retire(held);
  assert.equal(proof.anonymousSsoChallenges, proof.hosts);
  f.state.challengeAuthenticated = true;
  await assert.rejects(f.api.verifyRetired(held, proof), /active WAF deny/);
});
