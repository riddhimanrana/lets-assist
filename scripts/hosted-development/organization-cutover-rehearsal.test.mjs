import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  assertOwner,
  providerCli,
  provisionBranch,
  removeOwnedBranch,
  validateCredentials,
  verifyDispatch,
} from "./organization-cutover-branch.mjs";
import {
  branchRelay,
  candidateOrigin,
  legacyOrigin,
  verifyLegacyClosed,
} from "./organization-cutover-http.mjs";
import {
  prepareBranchRemoval,
  verifyLease,
  verifyLeaseForCleanup,
  verifyRunIdentity,
} from "./organization-cutover-owner.mjs";
import { createFixtureSessions } from "./organization-cutover-fixture-auth.mjs";
import {
  fixtureRoles,
  verifyStorage,
  verifyInactive,
} from "./organization-cutover-fixtures.mjs";
import { verifyWorker } from "./organization-cutover-consent-provider.mjs";

const sha = "a".repeat(40);
const name = `org-cutover-${sha.slice(0, 12)}-abcd4321abcd4321`;
const ref = "fixturebranchproject";
const provider = {
  name,
  id: "4f501238-8495-4a51-accf-70ab930b34ea",
  project_ref: ref,
  parent_project_ref: "fotdmeakexgrkronxlof",
  is_default: false,
  persistent: false,
  with_data: false,
  preview_project_status: "ACTIVE_HEALTHY",
  status: "MIGRATIONS_PASSED",
};
const jwt = (role, branch = ref) =>
  "x." +
  Buffer.from(JSON.stringify({ ref: branch, role })).toString("base64url") +
  ".test";
const info = {
  SUPABASE_URL: `https://${ref}.supabase.co`,
  POSTGRES_URL: `postgresql://postgres.${ref}:unusable@aws-0-us-west-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connect_timeout=10`,
  SUPABASE_ANON_KEY: jwt("anon"),
  SUPABASE_SERVICE_ROLE_KEY: jwt("service_role"),
};
const env = {
  GITHUB_REPOSITORY: "riddhimanrana/lets-assist",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/development",
  GITHUB_SHA: sha,
  CONFIRMATION: `rehearse-organization-cutover:${sha}`,
  GITHUB_RUN_ID: "1",
  GITHUB_RUN_ATTEMPT: "1",
  BRANCH_ID: provider.id,
  BRANCH_REF: ref,
};

test("pinned CLI create receipts retain their provider ID despite the stdout banner", () => {
  const raw = JSON.stringify(provider);
  const process = (stdout) => () => stdout;
  const create = ["create", name, "--no-with-data", "--no-persistent"];
  assert.deepEqual(
    providerCli(
      create,
      true,
      process("Created preview branch:\n" + raw + "\n"),
    ),
    provider,
  );
  assert.deepEqual(providerCli(["list"], true, process("[" + raw + "]")), [
    provider,
  ]);
  for (const unrecognized of ["unexpected output\n" + raw, raw + "\n" + raw])
    assert.throws(() => providerCli(create, true, process(unrecognized)));
  assert.throws(() =>
    providerCli(
      ["get", provider.id],
      true,
      process("Created preview branch:\n" + raw),
    ),
  );
});

test("owner retains the creation response, verifies an independent listing and deletes only its exact returned id", async () => {
  const calls = [];
  let row;
  const cli = (args) => {
    calls.push(args);
    if (args[0] === "list") return row ? [{ ...row }] : [];
    if (args[0] === "create") {
      assert.deepEqual(args, [
        "create",
        name,
        "--no-with-data",
        "--no-persistent",
      ]);
      row = provider;
      return { ...row };
    }
    assert.deepEqual(args, ["delete", provider.id]);
    row = undefined;
  };
  let receipt;
  await provisionBranch(
    name,
    (record) => {
      assert.equal(calls.length, 2);
      receipt = record;
    },
    { cli },
  );
  await removeOwnedBranch(receipt, { cli });
  await removeOwnedBranch(receipt, { cli });
  assert.equal(calls.filter(([op]) => op === "delete").length, 1);
});

test("a lost create response cannot adopt a same-name resource or issue a second create", async () => {
  let creates = 0,
    recorded = false;
  await assert.rejects(
    provisionBranch(
      name,
      () => {
        recorded = true;
      },
      {
        cli: ([op]) => {
          if (op === "list") return [];
          assert.equal(op, "create");
          creates++;
          throw new Error("unknown create result");
        },
      },
    ),
  );
  assert.equal(creates, 1);
  assert.equal(recorded, false);
  await assert.rejects(
    provisionBranch(
      name,
      () => {
        recorded = true;
      },
      {
        cli: ([op]) => {
          assert.equal(op, "list");
          return [provider];
        },
      },
    ),
  );
});

test("cleanup refuses shared, data-bearing, default, renamed or reassigned identities even with a valid-looking label", async () => {
  for (const change of [
    { parent_project_ref: "other" },
    { project_ref: provider.parent_project_ref },
    { project_ref: "ocbuygudvarsuxijxhau" },
    { project_ref: "b".repeat(20) },
    { id: "4f501238-8495-4a51-accf-70ab930b34ec" },
    { name: "renamed" },
    { git_branch: "development" },
    { pr_number: 42 },
    { is_default: true },
    { persistent: true },
    { with_data: true },
    { with_data: undefined },
  ]) {
    const moved = { ...provider, ...change };
    assert.throws(() => assertOwner(moved, name, provider));
    await assert.rejects(
      removeOwnedBranch(provider, {
        cli: ([op]) => {
          assert.equal(op, "list");
          return [moved];
        },
      }),
    );
  }
});

test("branch removal waits for a Google cleanup receipt bound to the same fixture grant", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cutover-removal-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const owner = { sha, name, provider };
  const consent = {
    branchId: provider.id,
    branchRef: ref,
    sha,
    digest: "e".repeat(64),
  };
  const save = (file, value) =>
    writeFileSync(join(dir, file), JSON.stringify(value));
  // A run without Google consent can be removed, and records the fence before
  // returning so an overlapping consent setup observes it before launching.
  prepareBranchRemoval(dir, owner);
  assert.ok(existsSync(join(dir, "branch-removal-started.json")));
  save("consent-started.json", consent);
  assert.throws(() => prepareBranchRemoval(dir, owner));
  for (const change of [
    { cleaned: false },
    { branchId: "different" },
    { branchRef: "other" },
    { sha: "b".repeat(40) },
    { digest: "c".repeat(64) },
  ]) {
    save("google-cleanup.json", { ...consent, cleaned: true, ...change });
    assert.throws(() => prepareBranchRemoval(dir, owner));
  }
  save("google-cleanup.json", { ...consent, cleaned: true });
  prepareBranchRemoval(dir, owner);
  save("consent-started.json", { ...consent, sha: "b".repeat(40) });
  save("google-cleanup.json", {
    ...consent,
    sha: "b".repeat(40),
    cleaned: true,
  });
  assert.throws(() => prepareBranchRemoval(dir, owner));
});

test("runner checks dispatch, independent ID/ref, project-bound keys and provider-installed proof before a write", () => {
  verifyDispatch(env);
  assert.throws(() =>
    verifyDispatch({ ...env, GITHUB_REF: "refs/heads/main" }),
  );
  const owner = { sha, name, provider, expires: Date.now() + 1800000 };
  const bundle = { owner, info, nonce: "b".repeat(64) };
  const seal = createHash("sha256")
    .update(
      JSON.stringify([
        sha,
        name,
        provider.id,
        ref,
        owner.expires,
        bundle.nonce,
      ]),
    )
    .digest("hex");
  const result = verifyLease(env, bundle, (url, sql) => {
    assert.equal(new URL(url).port, "5432");
    assert.ok(sql.startsWith("SELECT EXISTS"));
    assert.ok(sql.includes(seal));
    return "t";
  });
  assert.equal(result.branch.url, info.SUPABASE_URL);
  for (const wrong of [
    { BRANCH_ID: "different" },
    { BRANCH_REF: "ocbuygudvarsuxijxhau" },
    { GITHUB_SHA: "c".repeat(40) },
  ]) {
    let queries = 0;
    assert.throws(() =>
      verifyLease({ ...env, ...wrong }, bundle, () => {
        queries++;
        return "t";
      }),
    );
    assert.equal(queries, 0);
  }
  assert.throws(() => verifyLease(env, bundle, () => "f"));
  assert.throws(() =>
    verifyLease(
      env,
      { ...bundle, owner: { ...owner, expires: Date.now() - 1 } },
      () => "t",
    ),
  );
  for (const change of [
    { SUPABASE_URL: "https://api.lets-assist.com" },
    { SUPABASE_ANON_KEY: jwt("anon", "other") },
    { SUPABASE_SERVICE_ROLE_KEY: jwt("anon") },
    { POSTGRES_URL: info.POSTGRES_URL + "&host=other" },
    {
      POSTGRES_URL: info.POSTGRES_URL.replace(ref, provider.parent_project_ref),
    },
  ])
    assert.throws(() => validateCredentials(provider, { ...info, ...change }));
});

test("only verified cleanup may inspect a stale but otherwise valid branch lease", () => {
  const owner = { sha, name, provider, expires: Date.now() - 3600000 };
  const bundle = { owner, nonce: "f".repeat(64), info };
  const seal = createHash("sha256")
    .update(
      JSON.stringify([
        sha,
        name,
        provider.id,
        ref,
        owner.expires,
        bundle.nonce,
      ]),
    )
    .digest("hex");
  const read = (_url, sql) => (sql.includes(seal) ? "t" : "f");
  assert.throws(() => verifyLease(env, bundle, read));
  assert.equal(
    verifyLeaseForCleanup(env, bundle, read).resource.id,
    provider.id,
  );
  assert.throws(() =>
    verifyLeaseForCleanup({ ...env, BRANCH_REF: "wrong" }, bundle, read),
  );
  assert.throws(() =>
    verifyLeaseForCleanup(env, { ...bundle, nonce: "0".repeat(64) }, read),
  );
});

test("legacy retirement requires TCP refusal on the runner's loopback port", async () => {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  try {
    await assert.rejects(verifyLegacyClosed(port), /still reachable/u);
  } finally {
    const closed = once(listener, "close");
    listener.close();
    listener.closeAllConnections();
    await closed;
  }
  await verifyLegacyClosed(port);
});

test("loopback relay suspends the two real settlement PATCHes independently, forwards other traffic and preserves upstream failures", async (t) => {
  const seen = [];
  const upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    seen.push([req.method, req.url, body, req.headers.authorization]);
    if (req.url === "/storage/v1/redirect") {
      res.writeHead(307, { location: "/storage/v1/elsewhere" }).end();
      return;
    }
    res
      .writeHead(req.method === "PATCH" ? 409 : 200, {
        "content-type": "application/json",
      })
      .end(JSON.stringify({ upstream: true }));
  }).listen(0, "127.0.0.1");
  await once(upstream, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        upstream.close(resolve);
        upstream.closeAllConnections();
      }),
  );
  const relay = await branchRelay(
    `http://127.0.0.1:${upstream.address().port}`,
  );
  t.after(() => relay.close());
  const a = relay.hold("legacy"),
    b = relay.hold("email");
  const path = "/rest/v1/organization_invitations?id=eq.1";
  const patch = (values) =>
    fetch(relay.url + path, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer fictional",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(values),
    });
  const one = patch({ status: "accepted" }),
    two = patch({ email_delivery_status: "sent" });
  await Promise.all([a.entered, b.entered]);
  assert.equal(seen.length, 0);
  assert.equal(
    (
      await fetch(relay.url + "/auth/v1/user", {
        headers: { origin: candidateOrigin },
      })
    ).status,
    200,
  );
  a.release();
  const first = await one;
  assert.equal(first.status, 409);
  assert.deepEqual(await first.json(), { upstream: true });
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[1].slice(0, 3), [
    "PATCH",
    path,
    JSON.stringify({ status: "accepted" }),
  ]);
  assert.equal(seen[1][3], "Bearer fictional");
  b.release();
  assert.equal((await two).status, 409);
  assert.equal(a.calls, 1);
  assert.equal(b.calls, 1);
  assert.equal(
    (
      await fetch(relay.url + path, {
        headers: { origin: "https://example.test" },
      })
    ).status,
    403,
  );
  assert.equal(seen.length, 3);
  assert.equal((await fetch(relay.url + "/outside")).status, 404);
  assert.equal(seen.length, 3);
  assert.equal((await fetch(relay.url + "/storage/v1/redirect")).status, 502);
  assert.deepEqual(
    seen.slice(3).map((entry) => entry[1]),
    ["/storage/v1/redirect"],
  );
});

test("the relay requires a branch or fixture origin before listening", async () => {
  for (const origin of ["https://example.test", "http://127.0.0.1:4111/api"]) {
    await assert.rejects(
      branchRelay(origin),
      /Invalid rehearsal branch origin/u,
    );
  }
});

test("Google worker proof rejects empty, partially successful, deferred and wrong-organization responses", () => {
  const single = {
    processed: 1,
    deferredOrganizations: 0,
    results: [{ organizationId: provider.id, success: true }],
  };
  verifyWorker(single, provider.id);
  for (const wrong of [
    { processed: 0 },
    { deferredOrganizations: 1 },
    { discoveryIncomplete: true },
    { results: [] },
    { results: [{ organizationId: provider.id, success: false }] },
    { results: [{ organizationId: "other", success: true }] },
  ])
    assert.throws(() => verifyWorker({ ...single, ...wrong }, provider.id));
});

test("direct and reusable Development workflows share a non-skippable exact-SHA gate and contain only branch-scoped credentials", () => {
  const workflow = readFileSync(
    new URL(
      "../../.github/workflows/rehearse-organization-cutover.yml",
      import.meta.url,
    ),
    "utf8",
  );
  assert.ok(
    workflow.includes("workflow_call:") &&
      workflow.includes("workflow_dispatch:"),
  );
  assert.ok(
    workflow.includes(
      "name: Verify hosted organization cutover\n    if: always()",
    ),
  );
  assert.ok(
    workflow.includes(
      '"${RESULT}" == success && "${VERIFIED_SHA}" == "${GITHUB_SHA}"',
    ),
  );
  assert.ok(workflow.includes("environment: platform-acceptance"));
  assert.doesNotMatch(
    workflow,
    /SUPABASE_ACCESS_TOKEN|environment: production|CUTOVER_GOOGLE_REFRESH_TOKEN|continue-on-error/iu,
  );
});

test("owner cleanup follows only the exact bound run and trusted direct or reusable caller", () => {
  const run = {
    id: 19,
    head_sha: sha,
    head_branch: "development",
    event: "workflow_dispatch",
    display_title: `Rehearse organization cutover ${provider.id}`,
  };
  const owner = { sha, provider };
  for (const path of [
    ".github/workflows/rehearse-organization-cutover.yml",
    ".github/workflows/platform-hosted-development.yml",
  ])
    verifyRunIdentity({ ...run, path }, owner, "19");
  for (const changed of [
    { path: ".github/workflows/ci.yml" },
    { event: "pull_request" },
    { head_sha: "b".repeat(40) },
    { display_title: "Another rehearsal" },
    { head_branch: "main" },
    { id: 20 },
  ])
    assert.throws(() =>
      verifyRunIdentity(
        {
          ...run,
          path: ".github/workflows/platform-hosted-development.yml",
          ...changed,
        },
        owner,
        "19",
      ),
    );
});

const organizationId = "12345678-0000-4000-8000-000000000000";
const roster = Object.fromEntries(
  fixtureRoles.map((role, index) => [
    role,
    {
      id: `00000000-0000-4000-8000-00000000000${index}`,
      email: `cutover.${role}.12345678@local.test`,
    },
  ]),
);
const fixture = { ...roster, organizationId };
function fixtureLease(verify = verifyLease) {
  const owner = { sha, name, provider, expires: Date.now() + 1800000 };
  return verify(env, { owner, info, nonce: "b".repeat(64) }, () => "t").branch;
}

function fixtureTransport(role, overrides = {}) {
  const user = {
    ...fixture[role],
    app_metadata: {
      cutover_organization_id: organizationId,
      cutover_fixture_role: role,
    },
  };
  const calls = [];
  const dependencies = {
    adminClient(url, key) {
      assert.equal(url, info.SUPABASE_URL);
      assert.equal(key, info.SUPABASE_SERVICE_ROLE_KEY);
      return {
        auth: {
          admin: {
            async getUserById(id) {
              assert.equal(id, user.id);
              calls.push("lookup");
              return { data: { user: { ...user, ...overrides.lookup } } };
            },
            async generateLink(input) {
              calls.push("issue");
              assert.deepEqual(input, { type: "magiclink", email: user.email });
              return {
                data: {
                  properties: {
                    verification_type: "magiclink",
                    hashed_token: "fixture-only",
                    ...overrides.properties,
                  },
                  user: { ...user, ...overrides.issued },
                },
              };
            },
          },
        },
      };
    },
    sessionClient(url, key, options) {
      assert.equal(url, info.SUPABASE_URL);
      assert.equal(key, info.SUPABASE_ANON_KEY);
      return {
        auth: {
          async verifyOtp(input) {
            calls.push("verify");
            assert.deepEqual(input, {
              type: "email",
              token_hash: "fixture-only",
            });
            if (options.cookieOptions && !overrides.noCookies) {
              options.cookies.setAll([
                { name: options.cookieOptions.name, value: "fixture-only" },
              ]);
            }
            return {
              data: {
                user: { ...user, ...overrides.verified },
                session: { user: { ...user, ...overrides.session } },
              },
            };
          },
          async getUser() {
            calls.push("readSessionUser");
            return { data: { user: { ...user, ...overrides.current } } };
          },
          async signOut(options) {
            calls.push("signOut");
            assert.deepEqual(options, { scope: "local" });
            return { error: overrides.signOutError };
          },
        },
      };
    },
  };
  return { dependencies, calls };
}

test("fixture authentication requires the exact live lease and the created fictional roster before reading Auth", () => {
  const branch = fixtureLease();
  const unreachable = {
    adminClient: () => assert.fail("unexpected provider access"),
  };
  for (const unverified of [
    { ...branch },
    { ...branch, url: `https://${provider.parent_project_ref}.supabase.co` },
    fixtureLease(verifyLeaseForCleanup),
  ])
    assert.throws(
      () => createFixtureSessions(unverified, fixture, null, unreachable),
      /verified branch lease/,
    );
  for (const bad of [
    { organizationId: "bad" },
    { staff: { ...roster.staff, id: roster.legacy.id } },
    { staff: { ...roster.staff, email: roster.invited.email } },
    { staff: { ...roster.staff, email: "someone@example.org" } },
  ])
    assert.throws(
      () =>
        createFixtureSessions(
          branch,
          { ...fixture, ...bad },
          null,
          unreachable,
        ),
      /fixture roster/,
    );
});

test("each provider boundary rejects identity substitution before the session can be used", async () => {
  const expectedCalls = {
    lookup: ["lookup"],
    issued: ["lookup", "issue"],
    verified: ["lookup", "issue", "verify", "signOut"],
    session: ["lookup", "issue", "verify", "signOut"],
    current: ["lookup", "issue", "verify", "readSessionUser", "signOut"],
  };
  for (const [stage, expected] of Object.entries(expectedCalls)) {
    for (const mismatch of [
      { id: roster.invited.id },
      { email: roster.invited.email },
      {
        app_metadata: {
          cutover_organization_id: organizationId,
          cutover_fixture_role: "invited",
        },
      },
      {
        app_metadata: {
          cutover_organization_id: roster.invited.id,
          cutover_fixture_role: "staff",
        },
      },
    ]) {
      const { dependencies, calls } = fixtureTransport("staff", {
        [stage]: mismatch,
      });
      const sessions = createFixtureSessions(
        fixtureLease(),
        fixture,
        null,
        dependencies,
      );
      await assert.rejects(
        sessions.openPage(candidateOrigin, "staff", "/login"),
        /Provider identity/,
      );
      await sessions.close();
      assert.deepEqual(calls, expected);
    }
  }
});

test("fixture session exchange and cleanup fail closed on invalid link type, missing cookies and failed revocation", async () => {
  for (const [overrides, expected] of [
    [{ properties: { verification_type: "recovery" } }, /sign-in link/],
    [{ properties: { hashed_token: "" } }, /sign-in link/],
    [{ noCookies: true }, /session cookies/],
  ]) {
    const { dependencies } = fixtureTransport("staff", overrides);
    const sessions = createFixtureSessions(
      fixtureLease(),
      fixture,
      null,
      dependencies,
    );
    await assert.rejects(
      sessions.openPage(candidateOrigin, "staff", "/login"),
      expected,
    );
    await sessions.close();
  }
  const { dependencies, calls } = fixtureTransport("inactive", {
    signOutError: true,
  });
  const sessions = createFixtureSessions(
    fixtureLease(),
    fixture,
    null,
    dependencies,
  );
  await assert.rejects(sessions.native("unknown"), /fixture role/);
  assert.deepEqual(calls, []);
  await sessions.native("inactive");
  await assert.rejects(sessions.close(), /cleanup was not confirmed/);
});

test("native actors and both runner apps receive only identity-checked sessions", async () => {
  for (const role of ["inactive", "coordinator"]) {
    const { dependencies, calls } = fixtureTransport(role);
    const sessions = createFixtureSessions(
      fixtureLease(),
      fixture,
      null,
      dependencies,
    );
    assert.ok((await sessions.native(role)).auth);
    await sessions.close();
    assert.deepEqual(calls, [
      "lookup",
      "issue",
      "verify",
      "readSessionUser",
      "signOut",
    ]);
  }
  // Compare with the actual SSR client's namespace on the loopback relay.
  const relayAppClient = createServerClient(
    "http://127.0.0.1:4110",
    info.SUPABASE_ANON_KEY,
    {
      cookies: { getAll: () => [], setAll: () => {} },
    },
  );
  for (const origin of [candidateOrigin, legacyOrigin]) {
    const { dependencies, calls } = fixtureTransport("staff");
    const browser = {
      async newContext(options) {
        assert.deepEqual(options, { baseURL: origin });
        return {
          async addCookies(cookies) {
            calls.push("cookies");
            assert.deepEqual(cookies, [
              {
                name: relayAppClient.auth.storageKey,
                value: "fixture-only",
                url: origin,
                sameSite: "Lax",
              },
            ]);
          },
          async newPage() {
            return {
              setDefaultTimeout() {},
              url: () => origin + "/home",
              async goto(path) {
                calls.push(path);
                return { ok: () => true };
              },
            };
          },
        };
      },
    };
    const sessions = createFixtureSessions(
      fixtureLease(),
      fixture,
      browser,
      dependencies,
    );
    await assert.rejects(
      sessions.openPage("https://other.example", "staff", "/home"),
      /destination/,
    );
    await assert.rejects(
      sessions.openPage(origin, "staff", "//other.example"),
      /destination/,
    );
    assert.deepEqual(calls, []);
    await sessions.openPage(origin, "staff", "/home");
    await sessions.close();
    assert.deepEqual(calls, [
      "lookup",
      "issue",
      "verify",
      "readSessionUser",
      "cookies",
      "/home",
      "signOut",
    ]);
  }
});

test("Storage acts as the coordinator and removes the upload even if readback fails", async () => {
  for (const failReadback of [false, true]) {
    const removed = [];
    let uploaded;
    const session = {
      storage: {
        from(bucket) {
          assert.equal(bucket, "waiver-uploads");
          return {
            async upload(key, bytes, options) {
              assert.ok(key.startsWith(`project_waivers/${organizationId}/`));
              assert.equal(options.upsert, false);
              uploaded = { key, bytes };
              return {};
            },
            async remove(keys) {
              removed.push(...keys);
              return {};
            },
          };
        },
      },
    };
    const sessions = {
      native(role) {
        assert.equal(role, "coordinator");
        return session;
      },
    };
    const admin = {
      storage: {
        from(bucket) {
          assert.equal(bucket, "waiver-uploads");
          return {
            async download(key) {
              assert.equal(key, uploaded.key);
              return failReadback
                ? { error: true }
                : { data: new Blob([uploaded.bytes]) };
            },
          };
        },
      },
    };
    const run = verifyStorage(sessions, { projectId: organizationId, admin });
    if (failReadback) await assert.rejects(run, /fixture request failed/);
    else await run;
    assert.deepEqual(removed, [uploaded.key]);
  }
});

test("inactive access runs the scoped reads and rejected insert as the authenticated inactive user", async () => {
  const reads = [];
  let attempted = false;
  await verifyInactive(
    {
      native(role) {
        assert.equal(role, "inactive");
        return {
          from(table) {
            return {
              select(columns) {
                assert.equal(columns, "id");
                return {
                  match(where) {
                    assert.deepEqual(where, {
                      organization_id: organizationId,
                    });
                    reads.push(table);
                    return { data: [] };
                  },
                };
              },
              insert(row) {
                assert.equal(table, "organization_invitations");
                assert.equal(row.organization_id, organizationId);
                attempted = true;
                return { error: { code: "42501" } };
              },
            };
          },
        };
      },
    },
    { organizationId },
  );
  assert.deepEqual(reads, [
    "organization_invitations",
    "organization_calendar_events",
  ]);
  assert.equal(attempted, true);
});
