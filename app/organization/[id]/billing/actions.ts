"use server";

import Stripe from "stripe";
import { redirect } from "next/navigation";
import { z } from "zod";
import { buildMfaRedirectPath } from "@/lib/auth/mfa";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import {
  readBillingEstimate,
  recordTestSession,
} from "@/lib/payments/organization/store";
import {
  closeTestCheckout,
  openTestCheckout,
} from "@/lib/payments/organization/checkout";
import { billingSandbox } from "@/lib/payments/organization/sandbox";

async function checkoutContext(id: string) {
  if (!z.guid().safeParse(id).success) redirect("/organization");
  const billingPath = "/organization/" + id + "/billing";
  const { user, requiresMfa } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
  });
  if (requiresMfa) redirect(buildMfaRedirectPath(billingPath));
  if (!user) redirect("/login?redirect=" + encodeURIComponent(billingPath));
  const config = billingSandbox();
  if (!config) redirect(billingPath + "?checkout=unavailable");
  return { user, billingPath, config };
}

function stripeSessions(key: string) {
  return new Stripe(key, { maxNetworkRetries: 1, timeout: 10000 }).checkout
    .sessions;
}

export async function startTestCheckout(id: string, revision: string) {
  const { user, billingPath, config } = await checkoutContext(id);
  if (typeof revision !== "string" || !/^[0-9a-f]{32}$/u.test(revision))
    redirect(billingPath + "?checkout=unavailable");

  let destination = billingPath + "?checkout=unavailable";
  try {
    const estimate = await readBillingEstimate(user.id, id, {
      revision,
      origin: config.origin,
    });
    if (estimate?.id === id && estimate.checkout?.origin === config.origin)
      destination = await openTestCheckout(
        estimate,
        stripeSessions(config.key),
        recordTestSession,
      );
  } catch {
    // An ambiguous provider result leaves the durable reservation available for retry.
  }
  redirect(destination);
}

export async function endTestCheckout(id: string, reviewedId: string) {
  const { user, billingPath, config } = await checkoutContext(id);
  if (!z.guid().safeParse(reviewedId).success)
    redirect(billingPath + "?checkout=close-error");
  let destination = billingPath + "?checkout=close-error";
  try {
    const current = await readBillingEstimate(user.id, id);
    if (current?.id === id && current.checkout?.id === reviewedId) {
      await closeTestCheckout(current, reviewedId, stripeSessions(config.key));
      destination = billingPath + "?checkout=closing&attempt=" + reviewedId;
    }
  } catch {
    // The provider may already have expired the session. Never release the
    // reservation here or on redirect. The webhook is authoritative.
  }
  redirect(destination);
}
