import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { buttonVariants } from "@/components/ui/button-variants";
import { buildMfaRedirectPath } from "@/lib/auth/mfa";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import {
  billingSandbox,
  billingReceiptSandbox,
} from "@/lib/payments/organization/sandbox";
import {
  readBillingEstimate,
  readTestActivity,
} from "@/lib/payments/organization/store";
import { BudgetPlanner } from "./BudgetPlanner";
import { CheckReceipt } from "./CheckoutButton";
import { amount, monthName } from "./format";
import { TestCheckout } from "./TestCheckout";

export const metadata: Metadata = { title: "Organization billing" };

export default async function BillingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ checkout?: string; attempt?: string }>;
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
  const { checkout: status, attempt } = await searchParams;
  const sandbox = billingSandbox();
  const receipts = billingReceiptSandbox();
  const activity = receipts ? await readTestActivity(user.id, estimate.id) : [];
  const showTestBilling = Boolean(sandbox || receipts);
  const month = monthName(quote.period);
  // Existing Stripe return URLs carry no session identifier. A previous
  // month's open checkout can still settle after the next estimate opens.
  const earlierPending = activity?.some(
    (item) => item.period < quote.period && item.state === "open",
  );
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-6 sm:px-6 sm:py-8">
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
        description={
          showTestBilling
            ? "Proposed monthly pricing in USD, based on current active membership and enabled plugins."
            : "No payment is due. This estimate uses proposed monthly prices in USD for active members and enabled plugins."
        }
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
        id="plugin-prices"
        className="scroll-mt-24"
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
      {showTestBilling && (
        <TestCheckout
          estimate={estimate}
          origin={sandbox?.origin}
          status={earlierPending && status === "returned" ? undefined : status}
          attempt={attempt}
        />
      )}
      {activity === null ? (
        <p role="alert">
          Test payment history could not load. Refresh to try again.
        </p>
      ) : (
        showTestBilling &&
        (activity.length > 0 || status === "returned") && (
          <SettingsSection
            title="Test payment history"
            description="Most recent 12 checkout periods in UTC. Amounts reflect the estimate when each checkout opened."
          >
            {earlierPending && (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <p role="status">
                  Waiting for Stripe confirmation for an earlier month.
                </p>
                <CheckReceipt automatic={status === "returned"} />
              </div>
            )}
            {activity.length === 0 ? (
              <p>No test receipts to show yet.</p>
            ) : (
              <ul className="divide-y">
                {activity.map((item) => (
                  <li
                    key={item.period}
                    className="flex flex-wrap justify-between gap-2 py-2 text-sm"
                  >
                    <div>
                      <p className="font-medium">
                        {monthName(item.period)} ·{" "}
                        {item.state === "paid"
                          ? "Test payment confirmed"
                          : "Awaiting confirmation"}
                      </p>
                      <p className="text-muted-foreground">
                        {item.activeMembers.toLocaleString("en-US")} active
                        members · {amount(item.membershipCents)} for members ·{" "}
                        {amount(item.pluginCents)} for plugins
                      </p>
                    </div>
                    <span className="font-medium tabular-nums">
                      {amount(item.subtotalCents)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </SettingsSection>
        )
      )}
      <BudgetPlanner quote={quote} />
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
    </div>
  );
}
