import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { updateSession } from "./proxy";

const actorId = "00000000-0000-4000-8000-000000000001";
const verifiedFactor = {
  id: "00000000-0000-4000-8000-000000000002",
  factor_type: "totp",
  status: "verified",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

async function runAuthenticatedRequest(options: {
  pathname?: string;
  aal?: "aal1" | "aal2";
  factors?: Record<string, string>[];
  sessionFactors?: Record<string, string>[];
  userStatus?: number;
  recoverAfterFirstRead?: boolean;
  userError?: string;
  freshUserId?: string;
  freshUserMetadata?: Record<string, unknown>;
  freshAppMetadata?: Record<string, unknown>;
  expired?: boolean;
  refreshStatus?: number;
}) {
  const previousFetch = globalThis.fetch;
  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const previousKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicKey = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const kid = crypto.randomUUID();
  const unsigned = `${encode({ alg: "ES256", kid, typ: "JWT" })}.${encode({
    sub: actorId,
    aud: "authenticated",
    exp: options.expired ? now - 60 : now + 3600,
    iat: now,
    aal: options.aal ?? "aal1",
    role: "authenticated",
  })}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    pair.privateKey,
    new TextEncoder().encode(unsigned),
  );
  const token = `${unsigned}.${Buffer.from(signature).toString("base64url")}`;
  const user = {
    id: actorId,
    aud: "authenticated",
    email: "fixture@example.test",
    app_metadata: {},
    user_metadata: {},
    created_at: "2026-01-01T00:00:00Z",
    factors: options.sessionFactors ?? [],
  };
  const session = {
    access_token: token,
    refresh_token: "fixture-refresh",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: options.expired ? now - 60 : now + 3600,
    user,
  };
  const realNow = Date.now;
  let refreshCalls = 0;
  let userCalls = 0;
  let logoutCalls = 0;
  let authorized = false;
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://request-audit.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "fixture-key";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.endsWith("/.well-known/jwks.json")) {
        return Response.json({
          keys: [{ ...publicKey, kid, alg: "ES256", use: "sig" }],
        });
      }
      if (url.includes("/token?") && options.refreshStatus) {
        refreshCalls++;
        // Let the SDK retry the first 503, then simulate a slow provider
        // consuming the rest of its refresh window without waiting 25 seconds.
        if (refreshCalls === 2) Date.now = () => realNow() + 30_000;
        return Response.json(
          {
            code: "unexpected_failure",
            message: "Synthetic temporary auth outage",
          },
          { status: options.refreshStatus },
        );
      }
      if (url.endsWith("/user")) {
        userCalls++;
        if (
          options.userStatus &&
          (!options.recoverAfterFirstRead || userCalls === 1)
        ) {
          return Response.json(
            {
              code: options.userError,
              error_code: options.userError,
              message: "Fixture auth failure",
            },
            { status: options.userStatus },
          );
        }
        return Response.json({
          ...user,
          id: options.freshUserId ?? actorId,
          user_metadata: options.freshUserMetadata ?? {},
          app_metadata: options.freshAppMetadata ?? {},
          factors: options.factors ?? [],
        });
      }
      if (url.includes("/logout")) {
        logoutCalls++;
        return new Response(null, { status: 204 });
      }
      throw new Error(
        `Unexpected request in proxy test: ${new URL(url).pathname}`,
      );
    }) as typeof fetch;
    const request = new NextRequest(
      `https://app.example.test${options.pathname ?? "/organization/fictional-csf?tab=csf-home"}`,
      {
        headers: {
          cookie: `sb-request-audit-auth-token=base64-${encode(session)}`,
        },
      },
    );
    const response = await updateSession(request, {
      onAuthenticatedPassThrough: async () => {
        authorized = true;
        return null;
      },
    });
    return { response, refreshCalls, userCalls, logoutCalls, authorized };
  } finally {
    Date.now = realNow;
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
    if (previousKey === undefined)
      delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = previousKey;
  }
}

test("signed-in volunteers can read FAQ without losing authentication redirects", async () => {
  const faq = await runAuthenticatedRequest({ pathname: "/faq" });
  assert.equal(faq.response.status, 200);
  assert.equal(faq.response.headers.get("location"), null);
  assert.equal(faq.response.headers.get("cache-control"), "private, no-store");

  const login = await runAuthenticatedRequest({ pathname: "/login" });
  assert.equal(login.response.status, 307);
  assert.equal(
    login.response.headers.get("location"),
    "https://app.example.test/home",
  );
});

test("authenticated login links reach the page that resolves their continuation", async () => {
  for (const query of [
    "redirect=%2Fprojects%2Ffixture%2Fhours",
    "invite_token=fixture",
  ]) {
    const result = await runAuthenticatedRequest({
      pathname: `/login?${query}`,
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.response.headers.get("location"), null);
  }
});

test("a saved staff invitation reaches the login page, including after MFA", async () => {
  const freshUserMetadata = {
    pending_staff_token: "fictional-staff-token",
    pending_staff_org_username: "fictional-org",
  };
  const plain = await runAuthenticatedRequest({
    pathname: "/login",
    freshUserMetadata,
  });
  assert.equal(plain.response.status, 200);
  for (const pathname of [
    "/login",
    "/login?redirect=%2Fprojects%3Fsort%3Ddate%26page%3D2",
  ]) {
    const challenge = await runAuthenticatedRequest({
      pathname,
      freshUserMetadata,
      factors: [verifiedFactor],
    });
    const destination = new URL(challenge.response.headers.get("location")!);
    assert.equal(destination.pathname, "/auth/mfa");
    const resume = new URL(
      destination.searchParams.get("redirect")!,
      destination.origin,
    );
    const original = new URL(pathname, destination.origin);
    assert.equal(resume.pathname, "/login");
    assert.equal(
      resume.searchParams.get("redirect"),
      original.searchParams.get("redirect"),
    );
    const after = await runAuthenticatedRequest({
      pathname: resume.pathname + resume.search,
      freshUserMetadata,
      aal: "aal2",
      factors: [verifiedFactor],
    });
    assert.equal(after.response.status, 200);
  }
});

test("organization requests read the authoritative auth user once", async () => {
  const result = await runAuthenticatedRequest({});
  assert.equal(result.response.status, 200);
  assert.equal(result.authorized, true);
  assert.equal(result.userCalls, 1);
  assert.equal(
    result.response.headers.get("Cache-Control"),
    "private, no-store",
  );
});

test("fresh MFA enrollment requires step-up even when session factors are stale", async () => {
  const result = await runAuthenticatedRequest({ factors: [verifiedFactor] });
  assert.equal(result.userCalls, 1);
  assert.equal(result.response.status, 307);
  assert.match(
    result.response.headers.get("location") ?? "",
    /\/auth\/mfa\?redirect=/,
  );
});

test("aal2 and unverified factors do not challenge again", async () => {
  for (const options of [
    { aal: "aal2" as const, factors: [verifiedFactor] },
    { factors: [{ ...verifiedFactor, status: "unverified" }] },
  ]) {
    const result = await runAuthenticatedRequest(options);
    assert.equal(result.response.status, 200);
    assert.equal(result.userCalls, 1);
  }
});

test("fresh removal of the last factor does not reuse cookie enrollment", async () => {
  const result = await runAuthenticatedRequest({
    sessionFactors: [verifiedFactor],
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.userCalls, 1);
});

test("verified phone factors retain SDK next-assurance step-up behavior", async () => {
  const result = await runAuthenticatedRequest({
    factors: [{ ...verifiedFactor, factor_type: "phone" }],
  });
  assert.equal(result.response.status, 307);
  assert.equal(result.userCalls, 1);
});

test("fresh auth lookup failure returns a retry without clearing the session", async () => {
  const result = await runAuthenticatedRequest({
    userStatus: 500,
    userError: "unexpected_failure",
  });
  assert.equal(result.response.status, 503);
  assert.equal(result.response.headers.get("Retry-After"), "5");
  assert.equal(
    result.response.headers.get("Cache-Control"),
    "private, no-store",
  );
  assert.equal(result.logoutCalls, 0);
});

test("banned, deleted, and mismatched fresh users cannot use the old claims", async () => {
  for (const options of [
    { userStatus: 403, userError: "user_banned" },
    { userStatus: 403, userError: "user_not_found" },
    { freshUserId: "00000000-0000-4000-8000-000000000099" },
  ]) {
    const result = await runAuthenticatedRequest(options);
    assert.equal(result.authorized, false);
    assert.equal(
      result.response.headers.get("Cache-Control"),
      "private, no-store",
    );
    assert.match(
      result.response.headers.get("set-cookie") ?? "",
      /sb-request-audit-auth-token=;.*Expires=Thu, 01 Jan 1970/,
    );
  }
});

test(
  "an expired access token and retryable refresh outage do not become a login redirect",
  { timeout: 5_000 },
  async () => {
    const result = await runAuthenticatedRequest({
      expired: true,
      refreshStatus: 503,
    });
    assert.equal(result.refreshCalls, 2);
    assert.equal(result.response.status, 503);
    assert.equal(result.response.headers.get("location"), null);
    assert.equal(result.response.headers.get("Retry-After"), "5");
    assert.equal(result.authorized, false);
    assert.equal(result.logoutCalls, 0);
    assert.doesNotMatch(
      result.response.headers.get("set-cookie") ?? "",
      /Expires=Thu, 01 Jan 1970/,
    );
  },
);

test("a transient proxy auth read recovers before the report request is refused", async () => {
  const result = await runAuthenticatedRequest({
    pathname: "/api/report-content",
    userStatus: 503,
    userError: "unexpected_failure",
    recoverAfterFirstRead: true,
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.userCalls, 2);
  assert.equal(result.logoutCalls, 0);
});

test("a restriction signs the user out without sharing the staff reason in the URL", async () => {
  const { response, logoutCalls, authorized } = await runAuthenticatedRequest({
    freshAppMetadata: {
      account_access: { status: "restricted", reason: "private case detail" },
    },
  });
  assert.equal(authorized, false);
  assert.equal(logoutCalls, 1);
  const target = new URL(response.headers.get("location")!);
  assert.equal(target.pathname, "/login");
  assert.equal(target.search, "?error=account-restricted");
});
