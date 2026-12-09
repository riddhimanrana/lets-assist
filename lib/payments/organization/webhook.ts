import "server-only";

import Stripe from "stripe";
import { BILLING_SCOPE } from "./checkout";
import { recordTestSession } from "./store";
import { billingSandbox } from "./sandbox";

export async function receiveTestCheckout(
  request: Request,
  config = billingSandbox(),
  record = recordTestSession,
) {
  if (!config) return new Response(null, { status: 503 });
  const signature = request.headers.get("stripe-signature");
  if (!signature) return new Response(null, { status: 400 });
  let event: Stripe.Event;
  try {
    event = await Stripe.webhooks.constructEventAsync(
      await request.text(),
      signature,
      config.webhookSecret,
    );
  } catch {
    return new Response(null, { status: 400 });
  }
  if (event.livemode !== false || event.account || event.context)
    return new Response(null, { status: 400 });
  if (
    event.type !== "checkout.session.completed" &&
    event.type !== "checkout.session.expired"
  )
    return new Response(null, { status: 204 });
  const session = event.data.object;
  if (session.metadata?.scope !== BILLING_SCOPE)
    return new Response(null, { status: 204 });
  const paid = event.type === "checkout.session.completed";
  if (
    session.livemode !== false ||
    !session.id.startsWith("cs_test_") ||
    session.mode !== "payment" ||
    session.currency !== "usd" ||
    !session.client_reference_id ||
    !session.metadata.organization_id ||
    session.amount_total === null ||
    (paid
      ? session.status !== "complete" || session.payment_status !== "paid"
      : session.status !== "expired")
  ) {
    return new Response(null, { status: 400 });
  }
  try {
    await record({
      checkoutId: session.client_reference_id,
      orgId: session.metadata.organization_id,
      sessionId: session.id,
      amountCents: session.amount_total,
      receipt: { id: event.id, outcome: paid ? "paid" : "expired" },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
  return new Response(null, { status: 204 });
}
