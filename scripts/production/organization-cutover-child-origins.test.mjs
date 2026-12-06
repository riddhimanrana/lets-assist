import assert from "node:assert/strict";
import test from "node:test";
import {
  childProjectId,
  listLegacyChildOrigins,
} from "./organization-cutover-child-origins.mjs";
import {
  root,
  vercelProvider,
} from "./organization-cutover-vercel-provider.mjs";

const group = "mfe_W64mCurqcnCgOvWojPr0FoRQUluS";
const branchHost = "root-git-main.vercel.app",
  fallbackHost = "root-prod.vercel.app";
const inv = {
  microfrontendGroupId: group,
  deployments: [{ id: "dpl_old" }, { id: "dpl_predecessor" }],
};

function deployment(
  id,
  projectId,
  target = "production",
  readyState = "READY",
) {
  return {
    id,
    uid: id,
    ownerId: root.team,
    projectId,
    readyState,
    target,
    url: `app-${id.slice(4)}.vercel.app`,
  };
}

function alias(host, id, selectors, childSelectors) {
  return {
    alias: host,
    deploymentId: id,
    projectId: childProjectId,
    microfrontends: {
      defaultApp: { projectId: root.project },
      applications: [
        {
          projectId: childProjectId,
          fallbackHost: "child-prod.vercel.app",
          ...childSelectors,
        },
        { projectId: root.project, fallbackHost, ...selectors },
      ],
    },
  };
}

function fixture() {
  const deployments = [
    deployment("dpl_child", childProjectId),
    deployment("dpl_preview", childProjectId, null),
    deployment("dpl_expired", childProjectId, null),
  ];
  const [child, preview, expired] = deployments;
  const rootDeployments = new Map(
    [
      "dpl_old",
      "dpl_predecessor",
      "dpl_held",
      "dpl_open",
      "dpl_dev",
      "dpl_canceled",
    ].map((id) => [
      id,
      deployment(
        id,
        root.project,
        id === "dpl_dev" ? null : "production",
        id === "dpl_canceled" ? "CANCELED" : "READY",
      ),
    ]),
  );
  const moving = new Map([
    [branchHost, "dpl_old"],
    [fallbackHost, "dpl_predecessor"],
  ]);
  const aliases = [
    alias(
      child.url,
      child.id,
      {
        branchAlias: branchHost,
        branchDeploymentId: "dpl_old",
        fallbackDeploymentId: "dpl_missing",
      },
      { deploymentId: child.id },
    ),
    alias(
      preview.url,
      preview.id,
      { deploymentId: "dpl_old", fallbackDeploymentId: "dpl_dev" },
      { deploymentId: preview.id },
    ),
    alias(
      expired.url,
      expired.id,
      { branchAlias: branchHost, deploymentId: "dpl_missing" },
      { deploymentId: expired.id },
    ),
    alias("child-git-main.vercel.app", child.id, { branchAlias: branchHost }),
    alias("child-prod.vercel.app", child.id, {}),
    alias(
      "orphan.vercel.app",
      "dpl_gone",
      { deploymentId: "dpl_missing" },
      { deploymentId: "dpl_gone" },
    ),
  ];
  const findDeployment = (ref) => {
    const childId = aliases.find((a) => a.alias === ref)?.deploymentId ?? ref;
    return (
      deployments.find((d) => d.id === childId || d.url === ref) ??
      rootDeployments.get(moving.get(ref) ?? ref)
    );
  };
  const findAlias = (ref) =>
    aliases.find((a) => a.alias === ref) ??
    (moving.has(ref)
      ? { alias: ref, deploymentId: moving.get(ref), projectId: root.project }
      : undefined);

  const calls = [];
  const f = { deployments, rootDeployments, moving, aliases, calls };
  function page(url, key, rows) {
    assert.equal(url.searchParams.get("projectId"), childProjectId);
    assert.equal(url.searchParams.get("target"), null);
    const until = url.searchParams.get("until");
    const start = until === null ? 0 : 1000 - Number(until);
    const items = rows.slice(start, start + 2);
    return {
      [key]: items,
      pagination: {
        count: items.length,
        next:
          start + items.length < rows.length
            ? 1000 - start - items.length
            : null,
      },
    };
  }
  const fetcher = async (url, init) => {
    // Only authenticated control-plane reads; any application host or bypass
    // header is an unexpected request and fails the integration fixture.
    assert.equal(url.origin, "https://api.vercel.com");
    assert.equal(init.method, "GET");
    assert.equal(url.searchParams.get("teamId"), root.team);
    assert.equal(
      new Headers(init.headers).has("x-vercel-protection-bypass"),
      false,
    );
    calls.push(url.pathname);
    const path = url.pathname,
      ref = path.split("/").at(-1);
    let data;
    if (path === "/v4/aliases") data = page(url, "aliases", aliases);
    else if (path === "/v7/deployments")
      data = page(url, "deployments", deployments);
    else if (path.startsWith("/v13/deployments/")) data = findDeployment(ref);
    else if (path.startsWith("/v4/aliases/")) data = findAlias(ref);
    else throw new Error("Unexpected API path");
    const result = f.respond ? f.respond(path, structuredClone(data)) : data;
    return result instanceof Response
      ? result
      : Response.json(result ?? {}, { status: result == null ? 404 : 200 });
  };
  const api = vercelProvider(
    {
      VERCEL_TEAM_ID: root.team,
      VERCEL_ROOT_PROJECT_ID: root.project,
      EXPECTED_GITHUB_REPOSITORY_ID: root.repo,
      VERCEL_TOKEN: "fixture",
      VERCEL_AUTOMATION_BYPASS_SECRET: "fixture",
    },
    fetcher,
  );
  f.run = (inventory = inv) => listLegacyChildOrigins(api, inventory);
  return f;
}

const heldOrigins = [
  { host: "app-child.vercel.app", deploymentId: "dpl_child" },
  { host: "app-preview.vercel.app", deploymentId: "dpl_preview" },
  { host: "child-git-main.vercel.app", deploymentId: "dpl_child" },
];

test("a share link on an immutable child with no legacy root does not stop retirement", async () => {
  const f = fixture();
  f.aliases[2].protectionBypass = { fixture: { scope: "shareable-link" } };
  await f.run();
  f.aliases[0].protectionBypass = { fixture: { scope: "shareable-link" } };
  await assert.rejects(
    f.run(),
    /legacy root is reachable through a shared child link/,
  );
});

test("complete project pages include Preview and return stable direct child IDs through hold and open", async () => {
  const f = fixture();
  assert.deepEqual(await f.run(), [
    ...heldOrigins,
    { host: "child-prod.vercel.app", deploymentId: "dpl_child" },
  ]);
  f.moving.set(fallbackHost, "dpl_held");
  assert.deepEqual(await f.run(), heldOrigins);
  f.moving.set(fallbackHost, "dpl_open");
  f.aliases.reverse();
  f.deployments.reverse();
  assert.deepEqual(await f.run(), heldOrigins);
  assert.ok(
    f.calls.includes("/v13/deployments/orphan.vercel.app") &&
      f.calls.includes("/v13/deployments/dpl_gone"),
  );
});

test("missing and canceled snapshots fall back by ID and never consult later moving hosts", async () => {
  const f = fixture();
  f.moving.set(fallbackHost, "dpl_held");
  Object.assign(f.aliases[0].microfrontends.applications[1], {
    deploymentId: "dpl_missing",
    branchDeploymentId: "dpl_canceled",
    fallbackDeploymentId: "dpl_old",
  });
  assert.deepEqual(await f.run(), heldOrigins);
  // A live Preview root takes precedence over the legacy fallback snapshot.
  f.aliases[0].microfrontends.applications[1].branchDeploymentId = "dpl_dev";
  // Only the child application has snapshot IDs on this commit alias.
  f.aliases[1].microfrontends.applications[1] = {
    projectId: root.project,
    fallbackHost,
    branchAlias: branchHost,
  };
  assert.deepEqual(await f.run(), [heldOrigins[2]]);
});

test("a missing moving branch falls back to the current host and follows promotion", async () => {
  const f = fixture();
  f.moving.delete(branchHost);
  assert.deepEqual(await f.run(), [
    ...heldOrigins,
    { host: "child-prod.vercel.app", deploymentId: "dpl_child" },
  ]);
  f.moving.set(fallbackHost, "dpl_held");
  assert.deepEqual(await f.run(), heldOrigins.slice(0, 2));
});

test("unknown group and incomplete legacy identity stop before routing reads; null needs no API", async () => {
  const f = fixture();
  assert.deepEqual(await f.run({ microfrontendGroupId: null }), []);
  for (const value of [
    {},
    { ...inv, microfrontendGroupId: "mfe_other" },
    { ...inv, deployments: [{}] },
  ]) {
    await assert.rejects(f.run(value), /group|legacy/i);
  }
  assert.equal(f.calls.length, 0);
});

test("live immutable child requires a project alias; two missing host records can be excluded", async () => {
  const f = fixture(),
    [removed] = f.aliases.splice(1, 1);
  await assert.rejects(f.run(), /absent from the alias inventory/);
  f.respond = (path, data) =>
    path === `/v13/deployments/${removed.alias}` ? null : data;
  const answer = await f.run();
  assert.ok(!answer.some(({ host }) => host === removed.alias));
});

test("orphan project aliases require absent child host and ID and a safe root selection", async () => {
  const f = fixture(),
    orphan = f.aliases.at(-1);
  orphan.microfrontends.applications[1].deploymentId = "dpl_old";
  await assert.rejects(f.run(), /Orphan child alias/);
  orphan.microfrontends.applications[1].deploymentId = "dpl_missing";
  for (const ref of [orphan.alias, orphan.deploymentId]) {
    f.respond = (path, data) =>
      path === `/v13/deployments/${ref}`
        ? deployment(orphan.deploymentId, childProjectId)
        : data;
    await assert.rejects(f.run(), /Orphan child alias/);
  }
});

test("rechecks missing higher-priority selectors, direct host bindings and complete inventory", async () => {
  for (const ref of [
    "dpl_missing",
    branchHost,
    "app-child.vercel.app",
    "/v4/aliases",
  ]) {
    const f = fixture();
    let reads = 0;
    f.respond = (path, data) => {
      if (path !== (ref.startsWith("/") ? ref : `/v13/deployments/${ref}`))
        return data;
      if (++reads < (ref.startsWith("/") ? 4 : 2)) return data;
      if (ref === "/v4/aliases")
        data.aliases[0].microfrontends.applications[1].deploymentId =
          "dpl_changed";
      else if (ref === "dpl_missing") return deployment(ref, root.project);
      else return { ...data, id: "dpl_changed" };
      return data;
    };
    await assert.rejects(f.run(), /changed|disagree/);
  }
});

test("incomplete pages, ambiguous selectors and foreign bindings reject without partial results", async () => {
  const cases = [
    ["/v7/deployments", (d) => d.pagination.count++, /pagination/],
    [
      "/v7/deployments",
      (d) => {
        d.deployments[0].ownerId = "team_other";
      },
      /inventory/,
    ],
    [
      "/v4/aliases",
      (d) => {
        d.aliases[0].projectId = root.project;
      },
      /binding/,
    ],
    [
      "/v4/aliases",
      (d) => {
        d.aliases[0].microfrontends.defaultApp.projectId = childProjectId;
      },
      /default/,
    ],
    [
      "/v4/aliases",
      (d) => {
        d.aliases[0].microfrontends.applications[0].projectId = "prj_other";
      },
      /selector/,
    ],
    [
      "/v4/aliases",
      (d) => {
        d.aliases[0].microfrontends.applications[1].unexpected = true;
      },
      /selector/,
    ],
    [
      "/v4/aliases/app-child.vercel.app",
      (d) => {
        d.redirect = "other.test";
      },
      /binding/,
    ],
    [
      "/v13/deployments/dpl_old",
      (d) => {
        d.projectId = childProjectId;
      },
      /foreign/,
    ],
    [
      "/v13/deployments/dpl_old",
      (d) => {
        d.readyState = "BUILDING";
      },
      /unsettled/,
    ],
    [
      "/v13/deployments/dpl_old",
      (d) => {
        d.target = null;
      },
      /Production/,
    ],
    [
      "/v13/deployments/app-preview.vercel.app",
      (d) => {
        d.ownerId = "team_other";
      },
      /foreign/,
    ],
    [
      `/v4/aliases/${branchHost}`,
      (d) => {
        d.deploymentId = "dpl_foreign";
      },
      /disagree/,
    ],
  ];
  for (const [target, change, expected] of cases) {
    const f = fixture();
    f.respond = (path, data) => {
      if (path === target) change(data);
      return data;
    };
    await assert.rejects(f.run(), expected);
  }
  const f = fixture();
  f.respond = (path, data) =>
    path === "/v13/deployments/dpl_missing"
      ? new Response(null, { status: 403 })
      : data;
  await assert.rejects(f.run(), /403/);
});
