import "server-only";

import type Stripe from "stripe";
import type { BillingEstimate, TestSessionRecord } from "./store";

export const BILLING_SCOPE = "organization_monthly_estimate_v1";
type Session = Pick<
  Stripe.Checkout.Session,
  | "id"
  | "livemode"
  | "mode"
  | "status"
  | "currency"
  | "client_reference_id"
  | "metadata"
  | "amount_total"
  | "url"
>;
type Sessions = {
  create(
    params: Stripe.Checkout.SessionCreateParams,
    options: Stripe.RequestOptions,
  ): Promise<Session>;
  retrieve(id: string): Promise<Session>;
};

type Checkout = NonNullable<BillingEstimate["checkout"]>;

export function checkoutWindow(checkout: Checkout, now = Date.now()) {
  if (checkout.state === "paid") return "paid";
  if (checkout.expiresAt <= now / 1000) return "elapsed";
  // Stripe requires a new session's expiry to be at least 30 minutes away.
  if (!checkout.sessionId && checkout.expiresAt < now / 1000 + 31 * 60)
    return "too-late";
  return checkout.sessionId ? "resume" : "create";
}

function assertSession(session: Session, orgId: string, checkout: Checkout) {
  if (
    session.livemode !== false ||
    !session.id.startsWith("cs_test_") ||
    (checkout.sessionId !== null && session.id !== checkout.sessionId) ||
    session.mode !== "payment" ||
    session.currency !== "usd" ||
    session.client_reference_id !== checkout.id ||
    session.metadata?.scope !== BILLING_SCOPE ||
    session.metadata.organization_id !== orgId ||
    session.amount_total !== checkout.subtotalCents
  )
    throw new Error("Test session mismatch");
}

// A stale form must never close a replacement session. Only the signed event
// can free the monthly reservation, even when Stripe returns success here.
export async function closeTestCheckout(
  { checkout, id }: BillingEstimate,
  reviewedId: string,
  sessions: Pick<Sessions, "retrieve"> & {
    expire(
      id: string,
      params: Stripe.Checkout.SessionExpireParams,
      options: Stripe.RequestOptions,
    ): Promise<Session>;
  },
) {
  if (
    !checkout?.sessionId ||
    checkout.id !== reviewedId ||
    checkout.state !== "open" ||
    !checkout.sessionId.startsWith("cs_test_")
  )
    throw new Error("Test checkout changed");
  const session = await sessions.retrieve(checkout.sessionId);
  assertSession(session, id, checkout);
  if (session.status === "complete" || session.status === "expired") return;
  if (session.status !== "open") throw new Error("Unknown checkout state");
  const result = await sessions.expire(
    checkout.sessionId,
    {},
    {
      idempotencyKey: "organization-test-expire-" + checkout.id,
    },
  );
  assertSession(result, id, checkout);
  if (result.status !== "expired") throw new Error("Expiration pending");
}

export async function openTestCheckout(
  estimate: BillingEstimate,
  sessions: Sessions,
  record: (input: TestSessionRecord) => Promise<void>,
  now = Date.now(),
) {
  const { checkout, id: orgId, quote } = estimate;
  if (
    !checkout ||
    checkout.state !== "open" ||
    !checkout.matchesQuote ||
    checkout.subtotalCents !== quote.subtotalCents ||
    quote.customRequired ||
    quote.subtotalCents < 50 ||
    quote.subtotalCents > 99_999_999
  )
    throw new Error("Estimate unavailable");
  const returnUrl = checkout.origin + "/organization/" + orgId + "/billing";
  // Never recreate an ambiguous operation after its idempotency window.
  const window = checkoutWindow(checkout, now);
  if (window !== "create" && window !== "resume")
    throw new Error("Checkout awaiting reconciliation");
  const session = checkout.sessionId
    ? await sessions.retrieve(checkout.sessionId)
    : await sessions.create(
        {
          mode: "payment",
          payment_method_types: ["card"],
          adaptive_pricing: { enabled: false },
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: "usd",
                unit_amount: quote.subtotalCents,
                product_data: {
                  name: "Organization monthly estimate (test)",
                  description: quote.period.slice(0, 7) + " UTC",
                },
              },
            },
          ],
          metadata: { scope: BILLING_SCOPE, organization_id: orgId },
          client_reference_id: checkout.id,
          success_url: returnUrl + "?checkout=returned",
          cancel_url: returnUrl,
          expires_at: checkout.expiresAt,
        },
        { idempotencyKey: "organization-test-checkout-" + checkout.id },
      );

  assertSession(session, orgId, checkout);
  const url = session.url && new URL(session.url);
  if (
    session.status !== "open" ||
    !session.url ||
    !url ||
    url.username ||
    url.password ||
    url.origin !== "https://checkout.stripe.com"
  )
    throw new Error("Test session unavailable");
  if (!checkout.sessionId) {
    await record({
      checkoutId: checkout.id,
      orgId,
      sessionId: session.id,
      amountCents: quote.subtotalCents,
    });
  }
  return session.url;
}
