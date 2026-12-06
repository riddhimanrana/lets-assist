import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { boundQueries } from "./organization-cutover-branch.mjs";
import { client, checked } from "./organization-cutover-fixtures.mjs";

const identifier = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
export function testEmail(email) {
  assert.ok(
    typeof email === "string" &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) &&
      email === email.toLowerCase(),
    "A designated Google test email is required.",
  );
  return email;
}
export const uuid = (id) => {
  assert.match(id, identifier);
  return id;
};

export function consentDigest(bundle, fixture) {
  return createHash("sha256")
    .update(
      JSON.stringify([bundle.owner.sha, bundle.owner.provider.id, fixture]),
    )
    .digest("hex");
}

// Only the locally controlled branch owner calls this, after creating the
// fictional fixture on the empty, verified-740 branch.
export function bindPreparedFixture(bundle, branch, fixture) {
  const { admin: _admin, ...serialized } = fixture;
  const digest = consentDigest(bundle, serialized);
  const sql = boundQueries(branch.databaseUrl);
  sql.writeQuery(
    branch.databaseUrl,
    `BEGIN;
    CREATE TABLE organization_cutover_rehearsal_owner.google_fixture (
      digest text PRIMARY KEY, sheet_requested boolean NOT NULL DEFAULT false, sheet_id text,
      sheet_deleting boolean NOT NULL DEFAULT false, calendar_deleting boolean NOT NULL DEFAULT false
    );
    REVOKE ALL ON organization_cutover_rehearsal_owner.google_fixture FROM PUBLIC, anon, authenticated, service_role;
    INSERT INTO organization_cutover_rehearsal_owner.google_fixture (digest) VALUES ('${digest}');
    COMMIT;`,
  );
  return serialized;
}

export async function readPreparedConsent(bundle, branch) {
  if (!Object.hasOwn(bundle, "consentFixture")) return null;
  const fixture = bundle.consentFixture;
  const digest = consentDigest(bundle, fixture);
  const sql = boundQueries(branch.databaseUrl);
  assert.equal(
    sql.readQuery(
      branch.databaseUrl,
      `SELECT count(*) FROM organization_cutover_rehearsal_owner.google_fixture WHERE digest='${digest}'`,
    ),
    "1",
    "The prepared fixture differs from its source-bound database receipt.",
  );
  const admin = client(branch.url, branch.service);
  const id = uuid(fixture.organizationId),
    suffix = id.slice(0, 8);
  assert.equal(fixture.username, `cutover-${suffix}`);
  assert.equal(fixture.name, `Fictional organization ${suffix}`);
  assert.equal(fixture.projectTitle, `Fictional attendance ${suffix}`);
  const org = checked(
    await admin
      .from("organizations")
      .select("name,username")
      .eq("id", id)
      .single(),
  );
  assert.deepEqual(org, { name: fixture.name, username: fixture.username });
  const people = ["coordinator", "legacy", "invited", "inactive", "staff"];
  const ids = people.map((role) => {
    assert.equal(fixture[role].email, `cutover.${role}.${suffix}@local.test`);
    return uuid(fixture[role].id);
  });
  assert.equal(new Set(ids).size, people.length);
  for (const role of people) {
    const user = checked(
      await admin.auth.admin.getUserById(fixture[role].id),
    ).user;
    assert.equal(user.email, fixture[role].email);
  }
  const project = checked(
    await admin
      .from("projects")
      .select("creator_id,organization_id")
      .eq("id", uuid(fixture.projectId))
      .single(),
  );
  assert.deepEqual(project, {
    creator_id: fixture.coordinator.id,
    organization_id: id,
  });
  const member = checked(
    await admin
      .from("organization_members")
      .select("role,status")
      .eq("organization_id", id)
      .eq("user_id", fixture.coordinator.id)
      .single(),
  );
  assert.deepEqual(member, { role: "admin", status: "active" });
  const encryption = createHash("sha256")
    .update("organization-cutover-consent-v1\0")
    .update(bundle.nonce)
    .digest("hex");
  return {
    encryption,
    fixture: {
      ...fixture,
      admin,
      consent: {
        branch,
        digest,
        encryption,
        lease: uuid(bundle.owner.provider.id),
      },
    },
  };
}

export function checkBinding(row, scope, email) {
  const scopes = new Set(row?.granted_scopes?.split(/\s+/u));
  const allowed = new Set([
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/calendar.app.created",
  ]);
  assert.ok(
    testEmail(email) === row?.calendar_email &&
      row.is_active === true &&
      scopes.has(scope) &&
      [...scopes].every((item) => allowed.has(item)),
    "Connect the designated test account with the requested app-created resource permissions.",
  );
}

export async function readProductBindings(f) {
  const id = uuid(f.organizationId),
    user = uuid(f.coordinator.id);
  // Select only nonsecret metadata. Grant material stays in the application's
  // ordinary, server-side exact-purpose credential boundary.
  const rows = JSON.parse(
    boundQueries(f.consent.branch.databaseUrl).readQuery(
      f.consent.branch.databaseUrl,
      `SELECT coalesce(json_agg(json_build_object(
      'purpose', b.purpose, 'id', c.id, 'calendar_email', c.calendar_email, 'is_active', c.is_active,
      'granted_scopes', c.granted_scopes, 'expires', c.token_expires_at
    )), '[]'::json) FROM public.user_google_oauth_connection_bindings b
    JOIN public.user_calendar_connections c ON c.id=b.connection_id AND c.user_id=b.user_id AND c.provider=b.provider
    WHERE b.user_id='${user}' AND b.organization_id='${id}' AND b.provider='google' AND b.plugin_key IS NULL
    AND b.purpose IN ('organization_sheets','organization_calendar')
    AND EXISTS (SELECT 1 FROM app_private.google_oauth_attempts a WHERE a.user_id=b.user_id AND a.organization_id=b.organization_id
      AND a.purpose=b.purpose AND a.connection_id=c.id AND a.status='succeeded' AND a.outcome_code='connected')`,
    ),
  );
  return Object.fromEntries(rows.map((r) => [r.purpose, r]));
}
