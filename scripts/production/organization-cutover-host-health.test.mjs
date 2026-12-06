import assert from "node:assert/strict";
import test from "node:test";
import { childProjectId } from "./organization-cutover-child-origins.mjs";
import {
  isAnonymousSsoChallenge,
  verifyChildRetirement,
  verifyOrphanedPreviewHealth,
} from "./organization-cutover-host-health.mjs";
import { retirementRule } from "./organization-cutover-vercel-firewall.mjs";
import { root } from "./organization-cutover-vercel-provider.mjs";

const host = "fictional-child-immutable.vercel.app";
const old = "fictional-old-root.vercel.app";
const id = "dpl_childA";
const origins = [{ host, deploymentId: id }];
const grant = "fictional-child-automation-grant";
const health = "/api/plugins/dvhs-csf/health";

function fixture() {
  const project = {
    id: childProjectId,
    accountId: root.team,
    microfrontends: {
      isDefaultApp: false,
      enabled: true,
      groupIds: [root.group],
    },
    protectionBypass: { [grant]: { scope: "automation-bypass" } },
    ssoProtection: { deploymentType: "all_except_custom_domains" },
  };
  const binding = {
    projectId: childProjectId,
    ownerId: root.team,
    id,
    readyState: "READY",
  };
  const api = {
    async get(path) {
      if (path === `/v9/projects/${childProjectId}`) return project;
      assert.equal(path, `/v13/deployments/${host}`);
      return binding;
    },
  };
  const fetcher = async (url, options) => {
    assert.equal(url.origin, `https://${host}`);
    assert.equal(options.redirect, "manual");
    assert.deepEqual(options.headers, { "x-vercel-protection-bypass": grant });
    if (options.method === "GET" && url.pathname === health) {
      return Response.json({
        application: "dvhs-csf",
        runtimeProfile: "application",
      });
    }
    assert.ok(url.pathname === health || url.pathname === "/vc-ap-5431dc/");
    return new Response(null, {
      status: 403,
      headers: { "x-vercel-mitigated": "deny", "x-vercel-id": "fictional" },
    });
  };
  return { project, binding, api, fetcher };
}

test("the same rule retires root hosts and preserves read-only child routes", () => {
  const rule = retirementRule(
    "fictional",
    {
      origins: [[old, "dpl_root"]],
      childOrigins: origins,
      fingerprint: "fixture",
    },
    "baseline",
  );
  function denies(hostname, path, method) {
    return rule.conditionGroup.some((group) =>
      group.conditions.every((c) => {
        if (c.type === "host")
          return c.op === "inc" && c.value.includes(hostname);
        if (c.type === "method")
          return c.op === "ninc" && !c.value.includes(method);
        assert.deepEqual([c.type, c.op, c.neg], ["path", "re", true]);
        return !new RegExp(c.value, "i").test(path);
      }),
    );
  }
  for (const method of ["GET", "HEAD"]) {
    for (const path of [
      health,
      "/vc-ap-5431dc/_next/static/a.js",
      "/organization/fixture/plugins/dvhs-csf/access-proof",
    ]) {
      assert.equal(denies(host, path, method), false);
      assert.equal(denies(old, path, method), true);
    }
    for (const path of [
      "/api/health",
      "/vc-ap-5431dc/",
      "/auth/confirm",
      "/organization/fixture/settings",
    ]) {
      assert.equal(denies(host, path, method), true);
    }
  }
  assert.equal(denies(host, health, "OPTIONS"), true);
  assert.equal(denies(host, health, "POST"), true);
  assert.equal(denies(root.apex, "/organization", "POST"), false);
});

test("child checks prove the permitted health read and both deny conditions", async () => {
  const f = fixture();
  const requests = [];
  await verifyChildRetirement(f.api, origins, (url, options) => {
    requests.push([options.method, url.pathname]);
    return f.fetcher(url, options);
  });
  assert.deepEqual(requests, [
    ["GET", health],
    ["OPTIONS", health],
    ["GET", "/vc-ap-5431dc/"],
  ]);
  await assert.rejects(
    verifyChildRetirement(
      f.api,
      origins,
      async () => new Response(null, { status: 302 }),
    ),
    /health route/,
  );
  await assert.rejects(
    verifyChildRetirement(f.api, origins, async (url, options) =>
      options.method === "OPTIONS"
        ? new Response(null, { status: 403 })
        : f.fetcher(url, options),
    ),
    /expected retirement/,
  );
});

test("no credential leaves the provider if child ownership, host or protection is uncertain", async () => {
  for (const mutate of [
    (f) => {
      f.binding.id = "dpl_moved";
    },
    (f) => {
      f.binding.projectId = root.project;
    },
    (f) => {
      f.project.accountId = "team_other";
    },
    (f) => {
      f.project.protectionBypass = {};
    },
    (f) => {
      f.project.protectionBypass[grant].scope = "unknown";
    },
  ]) {
    const f = fixture();
    mutate(f);
    let sent = false;
    await assert.rejects(
      verifyChildRetirement(f.api, origins, () => {
        sent = true;
      }),
    );
    assert.equal(sent, false);
  }
});

test("a newly activated firewall can settle, with bounded reads that verify ownership on every retry", async () => {
  for (const outcome of [
    "settled",
    "expired",
    "changed-owner",
    "unexpected-response",
  ]) {
    const f = fixture();
    const waits = [];
    let attempts = 0;
    const run = verifyChildRetirement(
      f.api,
      origins,
      (url, options) => {
        if (options.method !== "OPTIONS") return f.fetcher(url, options);
        attempts++;
        if (outcome === "settled" && attempts === 2)
          return f.fetcher(url, options);
        return new Response(null, {
          status: outcome === "unexpected-response" ? 200 : 405,
          headers: { "x-vercel-id": "fixture" },
        });
      },
      async (ms) => {
        waits.push(ms);
        if (outcome === "changed-owner") f.binding.id = "dpl_moved";
      },
    );
    if (outcome === "settled") await run;
    else await assert.rejects(run, /retirement rule|origin changed/);
    if (outcome === "expired") assert.deepEqual(waits, [2000, 4000, 8000]);
    if (outcome === "settled") assert.equal(attempts, 2);
    if (outcome === "changed-owner" || outcome === "unexpected-response")
      assert.equal(attempts, 1);
  }
});

test("SSO proof binds the provider, source host, exact path, project protection mode and challenge shape", () => {
  const host = "legacy-fixture.vercel.app";
  const base = `https://vercel.com/sso-api?url=${encodeURIComponent("https://" + host + "/api/health")}&nonce=fixture`;
  const verify = (
    location,
    mode = "all_except_custom_domains",
    immutable = true,
    headers = {},
    status = 302,
  ) =>
    isAnonymousSsoChallenge(
      new Response(null, {
        status,
        headers: { "x-vercel-id": "fixture", location, ...headers },
      }),
      host,
      mode,
      immutable,
    );
  assert.equal(verify(base), true);
  assert.equal(
    verify(base, "prod_deployment_urls_and_all_previews", true),
    true,
  );
  for (const url of [
    base.replace("vercel.com", "observer.example"),
    base.replace("vercel.com", "user@vercel.com"),
    base.replace("https:", "http:"),
    base.replace("vercel.com", "vercel.com:444"),
    base.replace("/sso-api?", "/login?"),
    base.replace(host, "another-fixture.vercel.app"),
    base.replace("health", "other"),
    base.replace("nonce=fixture", "nonce="),
    base.replace("url=", "return="),
    base + "&url=duplicate",
    base + "#extra",
    "/relative",
  ])
    assert.equal(verify(url), false);
  assert.equal(verify(base, null), false);
  assert.equal(verify(base, "preview"), false);
  assert.equal(
    verify(base, "prod_deployment_urls_and_all_previews", false),
    false,
  );
  assert.equal(verify(base, "all", true, { "x-vercel-id": "" }), false);
  assert.equal(verify(base, "all", true, {}, 307), false);
});

test("orphaned Preview proof requires a Vercel denial or a verified missing deployment", async () => {
  const gone = { "x-vercel-error": "GONE", server: "Vercel" };
  for (const [status, headers, allowed] of [
    [404, { "x-vercel-error": "DEPLOYMENT_NOT_FOUND" }, true],
    [410, gone, true],
    [403, { "x-vercel-mitigated": "deny" }, true],
    [410, {}, false],
    [410, { ...gone, "x-vercel-id": "" }, false],
    [410, { ...gone, location: "/login" }, false],
    [410, { ...gone, server: "other" }, false],
    [410, { "x-vercel-error": "GONE" }, false],
    [410, { "x-vercel-error": "DEPLOYMENT_NOT_FOUND" }, false],
    [404, { "x-vercel-error": "GONE" }, false],
    [404, {}, false],
    [200, {}, false],
    [302, { location: "https://vercel.com" }, false],
  ]) {
    const run = verifyOrphanedPreviewHealth(
      [{ host }],
      async (url, options) => {
        assert.equal(url.href, `https://${host}/api/health`);
        assert.equal(options.headers, undefined);
        assert.equal(options.redirect, "manual");
        return new Response(null, {
          status,
          headers: { "x-vercel-id": "fixture", ...headers },
        });
      },
    );
    if (allowed) await run;
    else await assert.rejects(run, /Orphaned Preview/);
  }
});
