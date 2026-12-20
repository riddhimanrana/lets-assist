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
  expiresAt: Math.floor(Date.now() / 1000) + 7200,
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
const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  useRouter: () => ({ refresh: mock() }),
}));
let historyEnabled = false;
let checkoutEnabled = true;
mock.module("@/lib/payments/organization/sandbox", () => ({
  billingReceiptSandbox: () =>
    historyEnabled ? { webhookSecret: "whsec_test" } : null,
  billingSandbox: () =>
    checkoutEnabled
      ? {
          key: "sk_test_fixture",
          origin: "http://localhost:3000",
          webhookSecret: "whsec_test",
        }
      : null,
}));
const { default: Page } = await import("./page");
const { startTestCheckout, endTestCheckout } = await import("./actions");
const load = (returned = false) =>
  Page({
    params: Promise.resolve({ id: "fictional-org" }),
    searchParams: Promise.resolve(returned ? { checkout: "returned" } : {}),
  });
beforeEach(() => {
  historyEnabled = false;
  checkoutEnabled = true;
  rpc.mockClear();
  auth.mockClear();
});

test("outside a sandbox even a checkout return URL only shows pricing and planning", async () => {
  checkoutEnabled = false;
  const html = renderToStaticMarkup(await load(true));
  expect(html).toContain("Membership budget planner");
  expect(html).toContain("$15.00");
  expect(html).toContain("No payment is due");
  expect(html).not.toContain("Test checkout");
  expect(html).not.toContain("Test payment history");
  expect(html).not.toContain("Stripe");
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("a paused sandbox can still check an outstanding payment", async () => {
  checkoutEnabled = false;
  historyEnabled = true;
  rpc.mockResolvedValueOnce({ data: snapshot, error: null });
  rpc.mockResolvedValueOnce({
    data: [{ ...quote, state: "open" }],
    error: null,
  });
  const html = renderToStaticMarkup(await load(true));
  expect(html).toContain("Check receipt");
  expect(html).toContain("Test payment history");
  expect(html).not.toContain("Resume test checkout");
});

test("active sessions can be resumed or closed, stale quotes can only close, elapsed windows wait", async () => {
  const current = renderToStaticMarkup(await load());
  expect(current).toContain("Resume test checkout");
  expect(current).toContain("Confirm close");
  expect(current).not.toContain("cs_test_");
  for (const [changed, message] of [
    [{ matchesQuote: false }, "Your estimate changed"],
    [{ expiresAt: 1 }, "checkout window has ended"],
    [
      { sessionId: null, expiresAt: Math.floor(Date.now() / 1000) + 900 },
      "too close to expiry",
    ],
    [{ origin: "https://older.vercel.app" }, "earlier preview"],
  ] as const) {
    rpc.mockResolvedValueOnce({
      data: { ...snapshot, checkout: { ...checkout, ...changed } },
      error: null,
    });
    const html = renderToStaticMarkup(await load());
    expect(html).toContain(message);
    expect(html).not.toContain("Resume test checkout");
    expect(html).not.toContain("Open Stripe test checkout");
  }
});

test("a previous month's pending payment keeps refresh controls and never blocks another month's session", async () => {
  historyEnabled = true;
  for (const current of [null, checkout]) {
    rpc.mockResolvedValueOnce({
      data: { ...snapshot, checkout: current },
      error: null,
    });
    rpc.mockResolvedValueOnce({
      data: [{ ...quote, period: "2026-11-01", state: "open" }],
      error: null,
    });
    const html = renderToStaticMarkup(await load(true));
    expect(html).toContain(
      "Waiting for Stripe confirmation for an earlier month",
    );
    expect(html).toContain("Check receipt");
    expect(html).toContain(
      current ? "Resume test checkout" : "Open Stripe test checkout",
    );
    if (current) expect(html).toContain("Confirm close");
  }
});

test("a return in a new month shows only the old frozen receipt and never pays the new month", async () => {
  historyEnabled = true;
  rpc.mockResolvedValueOnce({
    data: { ...snapshot, checkout: null },
    error: null,
  });
  rpc.mockResolvedValueOnce({
    data: [
      {
        ...quote,
        state: "paid",
        period: "2026-11-01",
        subtotalCents: 1200,
        membershipCents: 200,
        activeMembers: 110,
      },
    ],
    error: null,
  });
  const html = renderToStaticMarkup(await load(true));
  expect(rpc).toHaveBeenLastCalledWith("organization_test_checkout_history", {
    p_actor: actor,
    p_org: id,
  });
  expect(html).toContain("November 2026 · Test payment confirmed");
  expect(html).toContain("$12.00");
  expect(html).toContain("Open Stripe test checkout");
  expect(html).not.toContain("Stripe confirmed a test payment of $15.00");
});

test("closing a session authenticates again and never reserves a new one", async () => {
  auth.mockResolvedValueOnce({ user: null, requiresMfa: true });
  await expect(endTestCheckout(id, id)).rejects.toThrow("NEXT_REDIRECT");
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  await expect(endTestCheckout(id, id)).rejects.toThrow("NEXT_REDIRECT");
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("organization_billing_estimate", {
    p_actor: actor,
    p_identifier: id,
    p_reviewed_quote: null,
    p_return_origin: null,
  });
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
