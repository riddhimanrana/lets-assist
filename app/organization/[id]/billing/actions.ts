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
import { openTestCheckout } from "@/lib/payments/organization/checkout";
import { billingSandbox } from "@/lib/payments/organization/sandbox";

export async function startTestCheckout(id: string, revision: string) {
  if (!z.guid().safeParse(id).success) redirect("/organization");
  const billingPath = "/organization/" + id + "/billing";
  const { user, requiresMfa } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
  });
  if (requiresMfa) redirect(buildMfaRedirectPath(billingPath));
  if (!user) redirect("/login?redirect=" + encodeURIComponent(billingPath));
  const config = billingSandbox();
  if (!config || !/^[0-9a-f]{32}$/u.test(revision))
    redirect(billingPath + "?checkout=unavailable");

  let destination = billingPath + "?checkout=unavailable";
  try {
    const estimate = await readBillingEstimate(user.id, id, {
      revision,
      origin: config.origin,
    });
    if (estimate)
      destination = await openTestCheckout(
        estimate,
        new Stripe(config.key).checkout.sessions,
        recordTestSession,
      );
  } catch {
    // An ambiguous provider result leaves the durable reservation available for retry.
  }
  redirect(destination);
}
