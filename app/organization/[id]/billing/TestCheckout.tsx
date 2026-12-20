import Link from "next/link";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { checkoutWindow } from "@/lib/payments/organization/checkout";
import type { BillingEstimate } from "@/lib/payments/organization/store";
import { CheckoutButton, CheckReceipt } from "./CheckoutButton";
import { endTestCheckout, startTestCheckout } from "./actions";
import { amount } from "./format";

function blockingReason({ checkout, quote }: BillingEstimate, origin?: string) {
  if (checkout?.state === "paid")
    return (
      "Stripe confirmed a test payment of " +
      amount(checkout.subtotalCents) +
      " for this month." +
      (!checkout.matchesQuote
        ? " Membership or plugins changed since that payment. The current estimate is shown above."
        : "")
    );
  if (checkout) {
    const window = checkoutWindow(checkout);
    if (window === "elapsed")
      return "The checkout window has ended. Wait for Stripe to confirm payment or expiration before starting again.";
    if (window === "too-late")
      return "This reservation is too close to expiry to open. Try again after it expires.";
    if (!checkout.matchesQuote)
      return "Your estimate changed. Close the previous checkout or wait for it to expire before starting again.";
    if (origin && checkout.origin !== origin)
      return "This session belongs to an earlier preview. Close it or wait for it to expire.";
  }
  if (quote.customRequired)
    return "Request a custom quote for the unpriced plugin before using test checkout.";
  if (!quote.subtotalCents)
    return "Your estimated monthly total is zero. No payment is needed.";
  if (quote.subtotalCents < 50)
    return "This estimate is below the USD $0.50 minimum for a Stripe test payment.";
  if (quote.subtotalCents > 99999999)
    return "Contact us for a custom quote for this amount.";
  if (!origin) return "Test checkout is turned off in this environment.";
  return null;
}

export function TestCheckout({
  estimate,
  status,
  attempt,
  origin,
}: {
  estimate: BillingEstimate;
  status?: string;
  attempt?: string;
  origin?: string;
}) {
  const { checkout, quote } = estimate;
  const open = checkout?.state === "open" ? checkout : null;
  const waiting = Boolean(
    open?.sessionId &&
    (status === "returned" || (status === "closing" && attempt === open.id)),
  );
  const hint = blockingReason(estimate, origin);
  const canEnd =
    open?.sessionId && origin && !waiting && checkoutWindow(open) === "resume";
  return (
    <SettingsSection
      title="Test checkout"
      description="Try a one-time payment for this estimate with Stripe test details. No money moves or subscription starts."
    >
      {status === "unavailable" && !waiting && checkout?.state !== "paid" && (
        <p role="alert">
          Checkout could not open. Review the current estimate and try again.
          Contact support if this continues.
        </p>
      )}
      {status === "close-error" && open && (
        <p role="alert">
          We could not verify that checkout closed. Check its status before
          trying again.
        </p>
      )}
      {open && (
        <p className="text-sm text-muted-foreground">
          Reserved amount {amount(open.subtotalCents)} · Checkout deadline{" "}
          <time dateTime={new Date(open.expiresAt * 1000).toISOString()}>
            {new Date(open.expiresAt * 1000).toLocaleString("en-US", {
              timeZone: "UTC",
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}{" "}
            UTC
          </time>
        </p>
      )}
      {waiting ? (
        <p role="status">
          Waiting for Stripe confirmation. We will check for an update for 30
          seconds. If it takes longer, check again or contact support.
        </p>
      ) : hint ? (
        <p className="text-sm text-muted-foreground" role="status">
          {hint}
        </p>
      ) : (
        <form
          action={startTestCheckout.bind(null, estimate.id, estimate.revision)}
        >
          <CheckoutButton
            label={
              open?.sessionId
                ? "Resume test checkout"
                : "Open Stripe test checkout"
            }
          />
          <p className="mt-2 text-sm text-muted-foreground">
            One test payment of {amount(quote.subtotalCents)} to Let&apos;s
            Assist.
          </p>
        </form>
      )}
      {open && (
        <div className="flex flex-wrap gap-3 items-center">
          <CheckReceipt automatic={waiting} />
          {waiting && (
            <Link
              className="text-sm underline underline-offset-4"
              href={`/organization/${estimate.id}/billing`}
            >
              View current checkout
            </Link>
          )}
          {canEnd && (
            <details className="text-sm">
              <summary className="cursor-pointer underline">
                Close this test checkout
              </summary>
              <p className="my-2">
                This ends the Stripe session for all admins. A new checkout can
                start once Stripe confirms expiration.
              </p>
              <form action={endTestCheckout.bind(null, estimate.id, open.id)}>
                <CheckoutButton label="Confirm close" closing />
              </form>
            </details>
          )}
        </div>
      )}
    </SettingsSection>
  );
}
