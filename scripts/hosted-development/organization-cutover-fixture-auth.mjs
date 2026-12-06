import { createServerClient } from "@supabase/ssr";
import { client, fixtureRoles } from "./organization-cutover-fixtures.mjs";
import { candidateOrigin, legacyOrigin } from "./organization-cutover-http.mjs";
import { requireFixtureLease } from "./organization-cutover-owner.mjs";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

function verifyIdentity(user, account, organizationId, role) {
  if (
    user?.id !== account.id ||
    user.email !== account.email ||
    user.app_metadata?.cutover_organization_id !== organizationId ||
    user.app_metadata?.cutover_fixture_role !== role
  )
    throw new Error(
      "Provider identity differs from the created fictional account.",
    );
}

export function createFixtureSessions(
  branch,
  fixture,
  browser,
  { adminClient = client, sessionClient = createServerClient } = {},
) {
  requireFixtureLease(branch);
  const { organizationId } = fixture;
  if (!uuid.test(organizationId))
    throw new Error("Invalid fictional fixture roster.");
  const accounts = new Map();
  const ids = new Set();
  for (const role of fixtureRoles) {
    const account = fixture[role];
    if (
      !uuid.test(account?.id) ||
      account.email !==
        `cutover.${role}.${organizationId.slice(0, 8)}@local.test` ||
      ids.has(account.id)
    )
      throw new Error("Invalid fictional fixture roster.");
    accounts.set(role, { id: account.id, email: account.email });
    ids.add(account.id);
  }

  const admin = adminClient(branch.url, branch.service).auth.admin;
  const sessions = new Set();
  async function signIn(role, forBrowser) {
    requireFixtureLease(branch);
    const account = accounts.get(role);
    if (!account) throw new Error("Unknown fictional fixture role.");
    const verify = (user) =>
      verifyIdentity(user, account, organizationId, role);
    const existing = await admin.getUserById(account.id);
    if (existing.error) throw new Error("Fictional account lookup failed.");
    verify(existing.data.user);
    requireFixtureLease(branch);
    const link = await admin.generateLink({
      type: "magiclink",
      email: account.email,
    });
    const hash = link.data?.properties?.hashed_token;
    if (
      link.error ||
      !hash ||
      link.data.properties.verification_type !== "magiclink"
    )
      throw new Error("Provider did not issue a fixture sign-in link.");
    verify(link.data.user);

    const cookies = new Map();
    const session = sessionClient(branch.url, branch.publishable, {
      // Both runner apps use supabase-js's default storage key for their
      // 127.0.0.1 relay. Exchange the credential directly at the verified
      // provider origin while using that cookie namespace for browser sessions.
      ...(forBrowser && { cookieOptions: { name: "sb-127-auth-token" } }),
      cookies: {
        getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
        setAll: (values) => {
          for (const { name, value } of values) {
            if (value) cookies.set(name, value);
            else cookies.delete(name);
          }
        },
      },
    });
    requireFixtureLease(branch);
    sessions.add(session);
    const login = await session.auth.verifyOtp({
      type: "email",
      token_hash: hash,
    });
    if (login.error || !login.data?.session)
      throw new Error("Provider did not verify the fixture sign-in.");
    verify(login.data.user);
    verify(login.data.session.user);
    const current = await session.auth.getUser();
    if (current.error)
      throw new Error("Fixture session identity lookup failed.");
    verify(current.data.user);
    return { session, cookies };
  }

  return {
    async native(role) {
      return (await signIn(role, false)).session;
    },
    async openPage(origin, role, path) {
      if (
        ![legacyOrigin, candidateOrigin].includes(origin) ||
        !path.startsWith("/") ||
        new URL(path, origin).origin !== origin
      )
        throw new Error(
          "Fixture browser destination is outside the runner apps.",
        );
      const { cookies } = await signIn(role, true);
      if (!cookies.size) throw new Error("Missing fixture session cookies.");
      const context = await browser.newContext({ baseURL: origin });
      try {
        await context.addCookies(
          [...cookies].map(([name, value]) => ({
            name,
            value,
            url: origin,
            sameSite: "Lax",
          })),
        );
        const page = await context.newPage();
        page.setDefaultTimeout(60000);
        const response = await page.goto(path, {
          waitUntil: "domcontentloaded",
        });
        if (!response?.ok() || page.url() !== new URL(path, origin).href)
          throw new Error("Unexpected runner application response.");
        return page;
      } catch {
        await context.close();
        throw new Error("The runner app did not open the fixture page.");
      }
    },
    async close() {
      const results = await Promise.allSettled(
        [...sessions].map((session) =>
          session.auth.signOut({ scope: "local" }),
        ),
      );
      sessions.clear();
      if (results.some((r) => r.status === "rejected" || r.value.error))
        throw new Error("Fixture session cleanup was not confirmed.");
    },
  };
}
