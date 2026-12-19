import { beforeEach, expect, mock, test } from "bun:test";

import { AuthSessionMissingError } from "@supabase/supabase-js";

mock.module("server-only", () => ({}));
let level = "aal1";
let secondFactor = false;
let cookieEnrolled = false;
const currentFactors = () =>
  secondFactor
    ? [{ id: "example", factor_type: "totp", status: "verified" }]
    : [];
let lookupFailed = false;
let deleted = false;
let account = "active";
let guest = false;
let missingSession = false;
let reads: string[] = [];

const actor = "10000000-0000-4000-8000-000000000059";
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => {
        reads.push("fresh user");
        if (missingSession)
          return { data: { user: null }, error: new AuthSessionMissingError() };
        return {
          data: {
            user: {
              id: actor,
              is_anonymous: guest,
              factors: currentFactors(),
              app_metadata: { account_access: { status: account } },
            },
          },
          error: null,
        };
      },
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({
          data: {
            currentLevel: level,
            nextLevel: cookieEnrolled ? "aal2" : level,
          },
          error: lookupFailed
            ? { message: "Fixture assurance unavailable" }
            : null,
        }),
        listFactors: async () => {
          reads.push("duplicate factor lookup");
          return { data: { all: currentFactors() }, error: null };
        },
      },
    },
    rpc: async (name: string) => {
      reads.push(name);
      return { data: deleted, error: null };
    },
  }),
}));
const { verifiedActionUser, verifiedActionIdentity } =
  await import("./verified-action-user");
beforeEach(() => {
  reads = [];
  level = "aal1";
  secondFactor = false;
  cookieEnrolled = false;
  lookupFailed = false;
  deleted = false;
  account = "active";
  guest = false;
  missingSession = false;
});

test("only an absent session permits guest access", async () => {
  missingSession = true;
  expect(await verifiedActionIdentity()).toEqual({
    user: null,
    signedOut: true,
  });
  missingSession = false;
  guest = true;
  expect((await verifiedActionIdentity()).signedOut).toBe(false);
  guest = false;
  secondFactor = true;
  expect((await verifiedActionIdentity()).signedOut).toBe(false);
  secondFactor = false;
  deleted = true;
  expect((await verifiedActionIdentity()).signedOut).toBe(false);
  deleted = false;
  lookupFailed = true;
  expect((await verifiedActionIdentity()).signedOut).toBe(false);
});

test("an anonymous auth session cannot use a registered account action", async () => {
  guest = true;
  expect(await verifiedActionUser()).toBeNull();
  expect(reads).toEqual(["fresh user"]);
});

test("current accounts without an enrolled factor can proceed", async () => {
  expect((await verifiedActionUser())?.id).toBe(actor);
  expect(reads).toEqual(["fresh user", "account_deletion_pending"]);
});
test("a new factor blocks the next action until the challenge is complete", async () => {
  expect((await verifiedActionUser())?.id).toBe(actor);
  secondFactor = true;
  expect(await verifiedActionUser()).toBeNull();
  level = "aal2";
  expect((await verifiedActionUser())?.id).toBe(actor);
  expect(reads.filter((entry) => entry === "fresh user")).toHaveLength(3);
});
test("removing the last factor takes effect even with the old browser session", async () => {
  cookieEnrolled = true;
  expect((await verifiedActionUser())?.id).toBe(actor);
  expect(reads).toEqual(["fresh user", "account_deletion_pending"]);
});

test("assurance service failures, removed accounts and new account restrictions all stop access", async () => {
  lookupFailed = true;
  expect(await verifiedActionUser()).toBeNull();
  lookupFailed = false;
  deleted = true;
  expect(await verifiedActionUser()).toBeNull();
  deleted = false;
  for (account of ["restricted", "banned"])
    expect(await verifiedActionUser()).toBeNull();
});
