import { beforeEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

const id = "e4000111-0000-4000-8000-000000000001";
const actor = "e4000111-0000-4000-8000-000000000002";
const quote = {
  period: "2026-12-01",
  activeMembers: 125,
  includedMembers: 100,
  unitCents: 20,
  membershipCents: 500,
  pluginCents: 1000,
  subtotalCents: 1500,
  customRequired: false,
  plugins: [
    {
      key: "fixture",
      name: "Test club plugin",
      installed: true,
      sponsored: false,
      cents: 1000,
    },
  ],
};
const checkout = {
  id,
  state: "open",
  sessionId: "cs_test_fixture",
  origin: "http://localhost:3000",
  expiresAt: 1,
  subtotalCents: 1500,
  matchesQuote: true,
};
const revision = "a".repeat(32);
const snapshot = {
  id,
  name: "Fictional organization",
  revision,
  quote,
  checkout,
};
const rpc = mock(
  async (
    _name: string,
    _args: Record<string, unknown>,
  ): Promise<{ data: unknown; error: null | { code: string } }> => ({
    data: snapshot,
    error: null,
  }),
);
const auth = mock(
  async (
    _options: unknown,
  ): Promise<{ user: null | { id: string }; requiresMfa?: boolean }> => ({
    user: { id: actor },
  }),
);
mock.module("@/lib/supabase/auth-helpers", () => ({ getAuthUser: auth }));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({ rpc }),
}));
mock.module("@/lib/payments/organization/sandbox", () => ({
  billingSandbox: () => ({
    key: "sk_test_fixture",
    origin: "http://localhost:3000",
    webhookSecret: "whsec_test",
  }),
}));
const { default: Page } = await import("./page");
const { startTestCheckout } = await import("./actions");
const load = (returned = false) =>
  Page({
    params: Promise.resolve({ id: "fictional-org" }),
    searchParams: Promise.resolve(returned ? { checkout: "returned" } : {}),
  });
beforeEach(() => {
  rpc.mockClear();
  auth.mockClear();
});

test("billing page uses the signed-in actor, displays a reviewed quote and never treats a return URL as payment", async () => {
  const html = renderToStaticMarkup(await load(true));
  expect(auth).toHaveBeenCalledWith({ sensitive: true, checkMfa: true });
  expect(rpc).toHaveBeenCalledWith("organization_billing_estimate", {
    p_actor: actor,
    p_identifier: "fictional-org",
    p_reviewed_quote: null,
    p_return_origin: null,
  });
  expect(html).toContain("$15.00");
  expect(html).toContain("Test club plugin");
  expect(html).toContain("Waiting for Stripe confirmation");
  expect(html).not.toContain("Stripe confirmed a test payment");
  rpc.mockResolvedValueOnce({
    data: { ...snapshot, checkout: { ...checkout, state: "paid" } },
    error: null,
  });
  expect(renderToStaticMarkup(await load())).toContain(
    "Stripe confirmed a test payment of $15.00",
  );
});

test("signed-out and unauthorized visitors cannot render billing details", async () => {
  auth.mockResolvedValueOnce({ user: null });
  await expect(load()).rejects.toThrow("NEXT_REDIRECT");
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  await expect(load()).rejects.toThrow("404");
});
test("direct checkout submission requires fresh authentication and a fresh database reservation", async () => {
  auth.mockResolvedValueOnce({ user: null, requiresMfa: true });
  await expect(startTestCheckout(id, revision)).rejects.toThrow(
    "NEXT_REDIRECT",
  );
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  await expect(startTestCheckout(id, revision)).rejects.toThrow(
    "NEXT_REDIRECT",
  );
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("organization_billing_estimate", {
    p_actor: actor,
    p_identifier: id,
    p_reviewed_quote: revision,
    p_return_origin: "http://localhost:3000",
  });
});
