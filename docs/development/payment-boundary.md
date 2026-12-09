# Online payment disposition

The legacy Stripe adapter is retired. Current DV seasonal membership keeps its
manual payment requirements and staff-recorded payment state. Online Checkout,
Connect onboarding and refunds cannot be enabled by adding environment keys or
changing a plugin setting. Compatibility exports return an explicit unavailable
result before database or provider writes. They remain only until the private
legacy caller and public import contract can be removed together.

The October 7 audit follow-up read all 119 root Vercel environment metadata
records and the six child records. Neither project had a Stripe key name. This
supports the source evidence that the adapter is dormant; it does not prove that
no Stripe account, historical transaction or separately hosted integration exists.
No payment provider state was changed and no financial record was deleted.

The existing webhook URL verifies signed raw input when an endpoint secret is
configured, then returns 503 because this application cannot durably process the
event. Invalid signatures return 400. Missing configuration also returns 503.
It never acknowledges an unrecorded transition with HTTP 200. Provider retries
are finite, so any existing endpoint must be reconciled and disabled by its
owner rather than left retrying forever. Inspect provider event history before
choosing that disposition.

A future supported payment feature requires its own scoped design: server-side
actor and organization authorization; typed billing access; operation intent
before external creation; stable provider idempotency; immutable signed-event
receipts; atomic state and audit updates; order-safe refund and payment handling;
reconciliation of ambiguous provider outcomes; and synthetic database/provider
failure tests. Live activation follows the normal release authorization boundary.

Reference: [Stripe webhook delivery behavior](https://docs.stripe.com/webhooks#event-delivery-behaviors).

## Organization billing estimates and Stripe sandbox

Organization admins can open **Settings → General → View organization billing**.
The proposed USD monthly estimate uses a point-in-time count of active organization
members across all roles. The first 100 are included and each additional member
adds $0.20. An organization with 125 active members has a $5.00 membership
estimate. Optional enabled plugins add their server catalog price. The proposed
DVHS CSF rate is $10.00 per organization per month. Required installations are
sponsored. An enabled plugin without a catalog rate requires a written quote
and blocks checkout. A private plugin appears only for an eligible organization.

The estimate uses UTC calendar months. Rate changes require a forward migration.
When preparing a custom quote, record expected headcount, seasonal use,
chapters, requested plugins and support, included seats, overage rate, discounts
and term. Obtain written approval before implementing any custom rate or
recurring charge. The foundation does not execute custom contracts.

### Configure test checkout

Use a dedicated Stripe sandbox account in a shared-local development instance
with loopback site and database URLs, or the isolated hosted `development`
branch preview. The repository's isolated CSF acceptance runner suppresses
provider access. Set these server-side variables in the selected environment.

| Variable                                 | Value                                                                 |
| ---------------------------------------- | --------------------------------------------------------------------- |
| `ORG_BILLING_TEST_CHECKOUT`              | `true`                                                                |
| `ORG_BILLING_STRIPE_TEST_KEY`            | The sandbox secret key beginning with `sk_test_`                      |
| `ORG_BILLING_STRIPE_TEST_WEBHOOK_SECRET` | The signing secret for this sandbox endpoint or local Stripe listener |

Configure the account endpoint for `checkout.session.completed` and
`checkout.session.expired` at `/api/webhooks/organization-billing`. For local
testing, forward those events using the Stripe CLI test listener and use the
listener's own signing secret. For hosted Development, the endpoint must be
reachable by Stripe through the approved preview configuration. The old
`/api/webhooks/stripe` URL serves the retired adapter.

An active admin can run a one-time card checkout for the reviewed estimate
between $0.50 and $999,999.99. The database recomputes the estimate, reserves
one operation per organization and UTC month, and freezes its amount and return
origin. Checkout uses a fixed two-hour expiry and the persisted operation ID for
Stripe idempotency. Returning from Stripe shows pending until a signed event
has committed. A paid sandbox receipt completes that month’s simulation.
It grants no entitlement and does not enroll the organization in a subscription.

If a webhook delivery fails, inspect the sandbox event and retry delivery to
this endpoint. A bound session needs signed expiration before another checkout
can open. An unbound operation whose URL was never released can be replaced
after its fixed expiry. If Stripe is still processing a test payment, allow
the signed event to settle and refresh the billing page. Keep the sandbox
account and endpoint signing secret paired through these retries.

Real subscriptions, proration, invoicing, taxes, and live credentials require
a separate release and pricing approval. Test sessions and receipts are stored
in dedicated private tables outside the legacy plugin payment ledger.
