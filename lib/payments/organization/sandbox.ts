import "server-only";

import { isLoopbackUrl } from "@/lib/auth/turnstile-policy";
import { assertDeploymentEnvironmentIsolation } from "@/scripts/verify-deployment-environment.mjs";

// A pause on new sessions must not strand signed receipts for existing ones.
export function billingReceiptSandbox(
  env: Record<string, string | undefined> = process.env,
) {
  const webhookSecret = env.ORG_BILLING_STRIPE_TEST_WEBHOOK_SECRET;
  if (
    !webhookSecret ||
    !/^whsec_[A-Za-z0-9_]+$/u.test(webhookSecret) ||
    env.CSF_LOCAL_FIXTURE_MODE === "1"
  )
    return null;

  if (
    env.VERCEL_ENV === "preview" &&
    env.VERCEL_GIT_COMMIT_REF === "development" &&
    /^[a-z0-9-]+\.vercel\.app$/u.test(env.VERCEL_URL ?? "")
  ) {
    try {
      assertDeploymentEnvironmentIsolation(env);
      return { webhookSecret, origin: "https://" + env.VERCEL_URL };
    } catch {
      return null;
    }
  }

  if (
    env.NODE_ENV === "development" &&
    !env.VERCEL &&
    !env.VERCEL_ENV &&
    !env.VERCEL_URL &&
    isLoopbackUrl(env.NEXT_PUBLIC_SITE_URL) &&
    isLoopbackUrl(env.NEXT_PUBLIC_SUPABASE_URL) &&
    !env.NEXT_PUBLIC_REMOTE_SUPABASE_URL
  ) {
    return {
      webhookSecret,
      origin: new URL(env.NEXT_PUBLIC_SITE_URL!).origin,
    };
  }
  return null;
}

export function billingSandbox(
  env: Record<string, string | undefined> = process.env,
) {
  const key = env.ORG_BILLING_STRIPE_TEST_KEY;
  if (
    env.ORG_BILLING_TEST_CHECKOUT !== "true" ||
    !key ||
    !/^(sk|rk)_test_[A-Za-z0-9_]+$/u.test(key)
  )
    return null;
  const receipts = billingReceiptSandbox(env);
  return receipts && { ...receipts, key };
}
