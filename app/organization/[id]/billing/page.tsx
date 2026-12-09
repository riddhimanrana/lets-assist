import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { buttonVariants } from "@/components/ui/button-variants";
import { buildMfaRedirectPath } from "@/lib/auth/mfa";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { billingSandbox } from "@/lib/payments/organization/sandbox";
import {
  readBillingEstimate,
  type BillingEstimate,
} from "@/lib/payments/organization/store";
import { startTestCheckout } from "./actions";
import { CheckoutButton } from "./CheckoutButton";

export const metadata: Metadata = { title: "Organization billing" };
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

function amount(cents: number) {
  return usd.format(cents / 100);
}

function checkoutHint({ quote, checkout }: BillingEstimate, enabled: boolean) {
  if (checkout?.state === "paid")
    return (
      "Stripe confirmed a test payment of " +
      amount(checkout.subtotalCents) +
      " for this month."
    );
  if (quote.customRequired)
    return "Request a custom quote for the unpriced plugin before using test checkout.";
  if (!enabled) return "Test checkout is turned off in this environment.";
  if (checkout && !checkout.matchesQuote)
    return "Your estimate changed after checkout opened. A new checkout is available once Stripe confirms the previous session expired.";
  if (!quote.subtotalCents) return "Your estimated monthly total is zero.";
  if (quote.subtotalCents < 50)
    return "This estimate is below the USD $0.50 minimum for a Stripe test payment.";
  if (quote.subtotalCents > 99999999)
    return "Contact us for a custom quote for this amount.";
  return null;
}

export default async function BillingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ checkout?: string }>;
}) {
  const { id } = await params;
  const path = "/organization/" + encodeURIComponent(id);
  const { user, requiresMfa } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
  });
  if (requiresMfa) redirect(buildMfaRedirectPath(path + "/billing"));
  if (!user)
    redirect("/login?redirect=" + encodeURIComponent(path + "/billing"));
  const estimate = await readBillingEstimate(user.id, id);
  if (!estimate) notFound();
  const { quote } = estimate;
  const status = (await searchParams).checkout;
  const waitingForReceipt =
    status === "returned" && estimate.checkout?.state === "open";
  const hint = checkoutHint(estimate, Boolean(billingSandbox()));
  const month = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(quote.period + "T00:00:00Z"));
  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <PageHeader
        title="Organization billing"
        description={estimate.name}
        breadcrumb={
          <Link
            className="text-muted-foreground text-sm underline"
            href={path + "/settings"}
          >
            Organization settings
          </Link>
        }
      />
      <SettingsSection
        title={month + " estimate"}
        description="Proposed monthly pricing in USD, based on current active membership and enabled plugins."
      >
        <dl className="grid gap-4">
          <div className="flex justify-between gap-4">
            <dt>
              Active members{" "}
              <span className="block text-sm text-muted-foreground">
                {quote.activeMembers.toLocaleString("en-US")} members · First{" "}
                {quote.includedMembers} included
              </span>
              <span className="block text-sm text-muted-foreground">
                {Math.max(
                  0,
                  quote.activeMembers - quote.includedMembers,
                ).toLocaleString("en-US")}{" "}
                additional members × {amount(quote.unitCents)} per month
              </span>
            </dt>
            <dd className="font-medium tabular-nums">
              {amount(quote.membershipCents)}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>Plugins</dt>
            <dd className="tabular-nums">{amount(quote.pluginCents)}</dd>
          </div>
          <div className="flex justify-between gap-4 border-t pt-4 font-semibold">
            <dt>
              {quote.customRequired
                ? "Priced items subtotal"
                : "Estimated total"}
            </dt>
            <dd className="tabular-nums">{amount(quote.subtotalCents)}</dd>
          </div>
        </dl>
      </SettingsSection>
      <SettingsSection
        title="Plugin prices"
        description="Monthly rates apply to enabled installations. Organization-required plugins are sponsored."
      >
        {quote.plugins.length ? (
          <ul className="divide-y">
            {quote.plugins.map((plugin) => (
              <li
                className="flex items-baseline justify-between gap-4 py-2"
                key={plugin.key}
              >
                <div>
                  {plugin.name}
                  <span className="block text-sm text-muted-foreground">
                    {plugin.installed ? "Enabled" : "Available"}
                  </span>
                </div>
                <span className="text-right tabular-nums">
                  {plugin.sponsored
                    ? "Sponsored"
                    : plugin.cents === null
                      ? "Custom quote"
                      : amount(plugin.cents) + " / month"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            No priced or enabled plugins for this organization.
          </p>
        )}
      </SettingsSection>
      <SettingsSection
        title="Test checkout"
        description="Try a one-time payment for this estimate with Stripe test details. No money moves or subscription starts."
      >
        {status === "unavailable" && (
          <p role="alert">
            Checkout could not open. Review the current estimate and try again.
            Contact support if this continues.
          </p>
        )}
        {waitingForReceipt && (
          <p role="status">
            Waiting for Stripe confirmation.{" "}
            <Link className="underline" href={path + "/billing"}>
              Check receipt
            </Link>
          </p>
        )}
        {waitingForReceipt ? null : hint ? (
          <p className="text-sm text-muted-foreground">{hint}</p>
        ) : (
          <form
            action={startTestCheckout.bind(
              null,
              estimate.id,
              estimate.revision,
            )}
          >
            <CheckoutButton />
          </form>
        )}
      </SettingsSection>
      <SettingsSection
        title="Custom pricing"
        description="Request a written quote for multiple chapters, seasonal membership, a sponsored program, or custom plugin support."
        footer={
          <Link
            className={buttonVariants({ variant: "outline" })}
            href="/contact"
          >
            Request a quote
          </Link>
        }
      >
        <p className="text-sm">
          Include your expected active member range, months of use, chapters,
          and required plugins. The quote should specify the included seats,
          overage rate, plugin fees, and effective dates.
        </p>
      </SettingsSection>
    </main>
  );
}
