import { expect, mock, test } from "bun:test";
import Stripe from "stripe";
import { openTestCheckout, closeTestCheckout, BILLING_SCOPE } from "./checkout";
import { billingReceiptSandbox, billingSandbox } from "./sandbox";
import type { BillingEstimate } from "./store";
import { receiveTestCheckout } from "./webhook";

const local = {
  NODE_ENV: "development",
  NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  ORG_BILLING_TEST_CHECKOUT: "true",
  ORG_BILLING_STRIPE_TEST_KEY: "sk_test_fixture",
  ORG_BILLING_STRIPE_TEST_WEBHOOK_SECRET: "whsec_fixture",
};
const preview = {
  ...local,
  NODE_ENV: "production",
  VERCEL: "1",
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "development",
  VERCEL_URL: "fixture-preview.vercel.app",
  EXPECTED_NON_PRODUCTION_SUPABASE_HOST: "fixture.supabase.co",
  NEXT_PUBLIC_SUPABASE_URL: "https://fixture.supabase.co",
};
test("sandbox needs opt-in, a test key, a signing secret and an isolated target", () => {
  expect(
    billingSandbox({
      ...local,
      ORG_BILLING_STRIPE_TEST_KEY: "rk_test_fixture",
    }),
  ).not.toBeNull();
  expect(billingSandbox(local)?.origin).toBe("http://localhost:3000");
  expect(billingSandbox(preview)?.origin).toBe(
    "https://fixture-preview.vercel.app",
  );
  for (const env of [
    { ...local, ORG_BILLING_TEST_CHECKOUT: "false" },
    { ...local, ORG_BILLING_STRIPE_TEST_KEY: "sk_live_fixture" },
    { ...local, ORG_BILLING_STRIPE_TEST_KEY: "rk_live_fixture" },
    { ...local, ORG_BILLING_STRIPE_TEST_WEBHOOK_SECRET: "" },
    { ...local, CSF_LOCAL_FIXTURE_MODE: "1" },
    { ...local, NEXT_PUBLIC_SUPABASE_URL: "https://api.lets-assist.com" },
    { ...local, NODE_ENV: "production" },
    { ...preview, VERCEL_ENV: "production" },
    { ...preview, VERCEL_GIT_COMMIT_REF: "main" },
    { ...preview, NEXT_PUBLIC_SUPABASE_URL: "https://wrong.supabase.co" },
    {
      ...preview,
      EXPECTED_NON_PRODUCTION_SUPABASE_HOST: "api.lets-assist.com",
      NEXT_PUBLIC_SUPABASE_URL: "https://api.lets-assist.com",
    },
  ]) {
    expect(billingSandbox(env)).toBeNull();
  }
});

const orgId = "67646033-14d3-4dfc-b746-1aa53f305bdf";
const operation = "a973d211-6371-47cd-8182-66a2572a093c";
const now = Date.UTC(2026, 11, 5);
const checkout = {
  id: operation,
  state: "open" as const,
  sessionId: null,
  origin: local.NEXT_PUBLIC_SITE_URL,
  expiresAt: now / 1000 + 7200,
  subtotalCents: 1060,
  matchesQuote: true,
};
const estimate: BillingEstimate = {
  id: orgId,
  name: "Fictional organization",
  revision: "fixture",
  checkout,
  quote: {
    period: "2026-12-01",
    activeMembers: 103,
    includedMembers: 100,
    unitCents: 20,
    membershipCents: 60,
    plugins: [
      {
        key: "fixture",
        name: "Fixture",
        installed: true,
        sponsored: false,
        cents: 1000,
      },
    ],
    pluginCents: 1000,
    subtotalCents: 1060,
    customRequired: false,
  },
};
const session = {
  id: "cs_test_fixture",
  livemode: false,
  mode: "payment" as const,
  status: "open" as const,
  currency: "usd",
  client_reference_id: operation,
  metadata: { scope: BILLING_SCOPE, organization_id: orgId },
  amount_total: 1060,
  url: "https://checkout.stripe.com/c/pay/cs_test_fixture",
};
test("retry after a lost receipt write sends identical checkout parameters and idempotency key", async () => {
  const create = mock(
    async (
      _params: Stripe.Checkout.SessionCreateParams,
      _options: Stripe.RequestOptions,
    ) => session,
  );
  const retrieve = mock(async () => session);
  const record = mock(async () => {});
  record.mockImplementationOnce(async () => {
    throw new Error("temporary write failure");
  });
  await expect(
    openTestCheckout(estimate, { create, retrieve }, record, now),
  ).rejects.toThrow();
  expect(
    await openTestCheckout(estimate, { create, retrieve }, record, now + 1000),
  ).toBe(session.url);
  expect(create.mock.calls[0]).toEqual(create.mock.calls[1]);
  const [params, options] = create.mock.calls[0]!;
  expect(options.idempotencyKey).toContain(operation);
  expect(params.mode).toBe("payment");
  expect(params.line_items?.[0]?.price_data?.unit_amount).toBe(1060);
  expect(params.success_url).toBe(
    "http://localhost:3000/organization/" +
      orgId +
      "/billing?checkout=returned",
  );
  expect(record).toHaveBeenLastCalledWith({
    checkoutId: operation,
    orgId,
    sessionId: session.id,
    amountCents: 1060,
  });
  await openTestCheckout(
    { ...estimate, checkout: { ...checkout, sessionId: session.id } },
    { create, retrieve },
    record,
    now,
  );
  expect(retrieve).toHaveBeenCalledWith(session.id);
  expect(create).toHaveBeenCalledTimes(2);
});
test("a retry can only return the exact unexpired session bound to its reservation", async () => {
  const create = mock(async () => session);
  const retrieve = mock(async () => session);
  const record = mock(async () => {});
  for (const changed of [
    { ...checkout, sessionId: "cs_test_different" },
    { ...checkout, sessionId: session.id, expiresAt: now / 1000 },
  ]) {
    await expect(
      openTestCheckout(
        { ...estimate, checkout: changed },
        { create, retrieve },
        record,
        now,
      ),
    ).rejects.toThrow();
  }
  expect(retrieve).toHaveBeenCalledTimes(1);
  expect(create).not.toHaveBeenCalled();
  expect(record).not.toHaveBeenCalled();
});
test("stale or finished attempts and live or mismatched provider objects cannot hand out a URL", async () => {
  const record = mock(async () => {});
  const create = mock(async () => session);
  const retrieve = mock(async () => session);
  for (const changed of [
    { ...checkout, matchesQuote: false },
    { ...checkout, state: "paid" as const },
    { ...checkout, expiresAt: now / 1000 },
  ]) {
    await expect(
      openTestCheckout(
        { ...estimate, checkout: changed },
        { create, retrieve },
        record,
        now,
      ),
    ).rejects.toThrow();
  }
  expect(create).not.toHaveBeenCalled();
  for (const changed of [
    { ...session, livemode: true },
    { ...session, amount_total: 1260 },
    { ...session, client_reference_id: "other" },
    { ...session, url: "https://fixture.example.test" },
  ]) {
    await expect(
      openTestCheckout(
        estimate,
        { create: async () => changed, retrieve },
        record,
        now,
      ),
    ).rejects.toThrow();
  }
  expect(record).not.toHaveBeenCalled();
});
const config = billingSandbox(local)!;
const event = {
  id: "evt_test_fixture",
  type: "checkout.session.completed",
  livemode: false,
  data: { object: { ...session, status: "complete", payment_status: "paid" } },
};
async function signed(value: unknown, tamper = false) {
  const payload = JSON.stringify(value);
  const signature = await Stripe.webhooks.generateTestHeaderStringAsync({
    payload,
    secret: config.webhookSecret,
  });
  return new Request("http://localhost/api/webhooks/organization-billing", {
    method: "POST",
    headers: { "stripe-signature": signature },
    body: tamper ? payload + " " : payload,
  });
}
test("pausing checkout or rotating the API key preserves signed receipts only in the sandbox", async () => {
  const paused = {
    ...local,
    ORG_BILLING_TEST_CHECKOUT: "false",
    ORG_BILLING_STRIPE_TEST_KEY: undefined,
  };
  const record = mock(async () => {});
  expect(billingSandbox(paused)).toBeNull();
  const verifier = billingReceiptSandbox(paused);
  expect(verifier).not.toHaveProperty("key");
  expect(
    (await receiveTestCheckout(await signed(event), verifier, record)).status,
  ).toBe(204);
  for (const env of [
    { ...paused, NODE_ENV: "production" },
    { ...paused, CSF_LOCAL_FIXTURE_MODE: "1" },
    { ...preview, VERCEL_GIT_COMMIT_REF: "main" },
    { ...paused, NEXT_PUBLIC_REMOTE_SUPABASE_URL: "https://other.invalid" },
  ])
    expect(billingReceiptSandbox(env)).toBeNull();
  expect(record).toHaveBeenCalledTimes(1);
});

test("a changed estimate can expire only its exact previous session with a stable retry key", async () => {
  const frozen = {
    ...estimate,
    checkout: { ...checkout, sessionId: session.id, matchesQuote: false },
    quote: { ...estimate.quote, subtotalCents: 2040 },
  };
  const retrieve = mock(async () => session);
  const expire = mock(
    async (
      _id: string,
      _params: Stripe.Checkout.SessionExpireParams,
      _options: Stripe.RequestOptions,
    ) => ({ ...session, status: "expired" as const }),
  );
  const api = { retrieve, expire };
  await expect(closeTestCheckout(frozen, "replacement", api)).rejects.toThrow();
  expect(retrieve).not.toHaveBeenCalled();
  for (const changed of [
    { ...session, livemode: true },
    { ...session, amount_total: 2040 },
    { ...session, id: "cs_test_other" },
    { ...session, client_reference_id: "other" },
    { ...session, metadata: { ...session.metadata, organization_id: "other" } },
  ])
    await expect(
      closeTestCheckout(frozen, operation, {
        retrieve: async () => changed,
        expire,
      }),
    ).rejects.toThrow();
  await closeTestCheckout(frozen, operation, {
    retrieve: async () => ({ ...session, status: "complete" }),
    expire,
  });
  expect(expire).not.toHaveBeenCalled();
  await closeTestCheckout(frozen, operation, api);
  await closeTestCheckout(frozen, operation, api);
  expect(expire.mock.calls[0]).toEqual([
    session.id,
    {},
    { idempotencyKey: "organization-test-expire-" + operation },
  ]);
  expect(expire.mock.calls[0]).toEqual(expire.mock.calls[1]);
});
test("signed checkout completion is acknowledged only after recording its exact terminal event", async () => {
  const record = mock(async () => {});
  record.mockImplementationOnce(async () => {
    throw new Error("write failed");
  });
  expect(
    (await receiveTestCheckout(await signed(event), config, record)).status,
  ).toBe(503);
  expect(
    (await receiveTestCheckout(await signed(event), config, record)).status,
  ).toBe(204);
  expect(record.mock.calls[0]).toEqual(record.mock.calls[1]);
  expect(record).toHaveBeenLastCalledWith({
    checkoutId: operation,
    orgId,
    sessionId: session.id,
    amountCents: 1060,
    receipt: { id: event.id, outcome: "paid" },
  });
  const expired = {
    ...event,
    id: "evt_expired",
    type: "checkout.session.expired",
    data: {
      object: { ...session, status: "expired", payment_status: "unpaid" },
    },
  };
  expect(
    (await receiveTestCheckout(await signed(expired), config, record)).status,
  ).toBe(204);
  expect(record).toHaveBeenLastCalledWith(
    expect.objectContaining({
      receipt: { id: "evt_expired", outcome: "expired" },
    }),
  );
});
test("tampered, live, unpaid and unrelated events never mutate a billing operation", async () => {
  const record = mock(async () => {});
  expect(
    (await receiveTestCheckout(await signed(event, true), config, record))
      .status,
  ).toBe(400);
  const change = (fields: object) => ({
    ...event,
    data: { object: { ...event.data.object, ...fields } },
  });
  for (const invalid of [
    { ...event, livemode: true },
    { ...event, account: "acct_fixture" },
    change({ payment_status: "unpaid" }),
    change({ client_reference_id: "bad-id" }),
    change({ amount_total: -1 }),
    change({ id: null }),
    {
      ...event,
      type: "checkout.session.expired",
      data: { object: { ...event.data.object, status: "expired" } },
    },
    change({ currency: "cad" }),
    change({ livemode: true }),
  ]) {
    expect(
      (await receiveTestCheckout(await signed(invalid), config, record)).status,
    ).toBe(400);
  }
  expect(
    (
      await receiveTestCheckout(
        await signed(change({ metadata: { scope: "other" } })),
        config,
        record,
      )
    ).status,
  ).toBe(204);
  expect(
    (await receiveTestCheckout(await signed(event), null, record)).status,
  ).toBe(503);
  expect(record).not.toHaveBeenCalled();
});
