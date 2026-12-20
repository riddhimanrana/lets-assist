import "server-only";

import Stripe from "stripe";
import { z } from "zod";
import { BILLING_SCOPE } from "./checkout";
import { recordTestSession } from "./store";
import { billingReceiptSandbox } from "./sandbox";

const receipt = z.object({
  id: z.string().regex(/^cs_test_[A-Za-z0-9_]+$/u),
  livemode: z.literal(false),
  mode: z.literal("payment"),
  currency: z.literal("usd"),
  client_reference_id: z.guid(),
  metadata: z.object({
    scope: z.literal(BILLING_SCOPE),
    organization_id: z.guid(),
  }),
  amount_total: z.int().min(50).max(99_999_999),
  status: z.enum(["complete", "expired"]),
  payment_status: z.enum(["paid", "unpaid"]),
});

export async function receiveTestCheckout(
  request: Request,
  config = billingReceiptSandbox(),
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
  if (!event || event.livemode !== false || event.account || event.context)
    return new Response(null, { status: 400 });
  if (
    event.type !== "checkout.session.completed" &&
    event.type !== "checkout.session.expired"
  )
    return new Response(null, { status: 204 });
  const object = event.data?.object;
  if (!object) return new Response(null, { status: 400 });
  if (object.metadata?.scope !== BILLING_SCOPE)
    return new Response(null, { status: 204 });
  const parsed = receipt.safeParse(object);
  if (!parsed.success || !/^evt_[A-Za-z0-9_]+$/u.test(event.id))
    return new Response(null, { status: 400 });
  const session = parsed.data;
  const paid = event.type === "checkout.session.completed";
  if (
    paid
      ? session.status !== "complete" || session.payment_status !== "paid"
      : session.status !== "expired" || session.payment_status !== "unpaid"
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
