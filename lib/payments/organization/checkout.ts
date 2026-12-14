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

export async function openTestCheckout(
  estimate: BillingEstimate,
  sessions: Sessions,
  record: (input: TestSessionRecord) => Promise<void>,
  now = Date.now(),
) {
  const { checkout, id: orgId, quote } = estimate;
  if (!checkout || checkout.state !== "open" || !checkout.matchesQuote)
    throw new Error("Estimate unavailable");
  const returnUrl = checkout.origin + "/organization/" + orgId + "/billing";
  // Stripe requires a new session's expiry to be at least 30 minutes away.
  // Never recreate an ambiguous operation after its idempotency window.
  if (
    checkout.expiresAt <= now / 1000 ||
    (!checkout.sessionId && checkout.expiresAt < now / 1000 + 31 * 60)
  )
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

  if (
    session.livemode !== false ||
    !session.id.startsWith("cs_test_") ||
    (checkout.sessionId !== null && session.id !== checkout.sessionId) ||
    session.mode !== "payment" ||
    session.status !== "open" ||
    session.currency !== "usd" ||
    session.client_reference_id !== checkout.id ||
    session.metadata?.scope !== BILLING_SCOPE ||
    session.metadata.organization_id !== orgId ||
    session.amount_total !== quote.subtotalCents ||
    !session.url ||
    new URL(session.url).origin !== "https://checkout.stripe.com"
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
