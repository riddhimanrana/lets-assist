# Development environments

Choose the environment before running commands. The shared local and isolated CSF stacks are different databases and must not be mixed.

## Runtime prerequisites

- Node.js `24.21.0`, pinned in `.node-version`; `package.json` accepts the supported Node 24 LTS line only.
- Bun `1.4.2`, pinned in `packageManager` and CI.
- Supabase CLI `2.120.0`, pinned by the isolated-stack scripts and workflows.

CI installs the declared Node runtime explicitly before Bun so every `node`-backed script uses the same supported runtime as hosted application code.

| Environment         | Purpose                                    | Start                                       | Data                                      | Production impact                       |
| ------------------- | ------------------------------------------ | ------------------------------------------- | ----------------------------------------- | --------------------------------------- |
| Shared local        | Platform and non-CSF work                  | `bun run supabase`, then `bun run dev:next` | Deterministic fictional platform fixtures | None                                    |
| Isolated CSF local  | CSF development and acceptance             | `bun run dev`                               | Namespaced fictional CSF fixture          | None                                    |
| Development preview | Hosted integration proof for `development` | CI/Vercel/Supabase workflow                 | Development-only resources                | None when correctly scoped              |
| Production          | Live product                               | Release from `main`                         | Live data                                 | Explicit release authorization required |

## Shared local

Run `bun run supabase`, wait for migration/seed/health verification, then start `bun run dev:next` in another terminal. This stack does not seed CSF. See [`scripts/local-dev/README.md`](../../scripts/local-dev/README.md).

## Isolated CSF local

Run `bun run dev`. The launcher owns a dedicated project name, ports, containers, volume, network, secrets, and teardown marker. Do not run shared-stack reset commands against it. One launcher-owned Next.js server must serve both `localhost` and `127.0.0.1` acceptance origins.

## Development preview

Hosted proof requires the actual `development` deployment, branch-scoped environment variables, a Development database/migration history, and authenticated browser acceptance. Local tests do not establish those facts.

The deployment build runs `scripts/verify-deployment-environment.mjs`. Every
non-Production Vercel environment must name the exact expected non-Production
Supabase host or project ref; a missing value, an unexpected host, HTTP, or either
known Production endpoint fails the build. The supported matrix is:

| Vercel scope                 | Database                                                                  | Email/provider posture                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `development` branch Preview | Persistent Development Supabase only                                      | Mailpit by default; Resend only with an explicit transport override, `RESEND_DEV_FROM_DOMAIN`, and test/allowlisted recipients |
| Other PR Preview             | Ephemeral branch with an exact expected ref, or no database/build failure | No provider access by default                                                                                                  |
| Production                   | Production Supabase, bound to `main` only                                 | Production credentials; promotion is separately authorized                                                                     |

Development Resend variables are deliberately additive rather than fallbacks:

- `EMAIL_TRANSPORT=resend` opts a Development Preview into provider delivery.
- `RESEND_DEV_FROM_DOMAIN` must exactly match the sender domain.
- `RESEND_DEV_RECIPIENT_ALLOWLIST` is a comma-separated synthetic/authorized
  allowlist; `@resend.dev` test addresses are always accepted.
- `RESEND_API_KEY` is a send-only key scoped to this environment. The deployed
  application does not load a Resend management key.
- `RESEND_WEBHOOK_SECRET_KEYRING` is versioned JSON with `activeKeyId` and
  `keys`. Keep the old `RESEND_WEBHOOK_SECRET` for one cutover release, then
  remove it only after the replacement endpoint records verified events.
- `CSF_RESEND_TOPIC_CONFIGURATION` contains versioned, non-secret topic IDs by
  organization and audience. Create topics in an operator-only process, then
  place only their IDs in the application environment.
- `ENCRYPTION_KEYRING` is versioned JSON with `activeKeyId` and `keys`. Keep
  `ENCRYPTION_KEY` while legacy OAuth ciphertext remains. Successful Google
  credential reads rewrite legacy or retained-key values under the active key.
  The key ID `legacy` is reserved and cannot appear in the keyring.
- `CSF_OPERATIONAL_ALERTS_ENABLED=true` lets the worker emit count-only alerts
  for communication backlog and unresolved import batches. No tenant, student,
  message, or workbook content enters those alerts.
- `PROJECT_FEEDBACK_WORKER_ENABLED` and
  `PAPER_SIGNUP_NOTIFICATION_WORKER_ENABLED` remain unset until their own
  Development acceptance is complete. Vercel Cron calls
  `/api/cron/paper-signup-notifications` every ten minutes; unset, each call
  answers `{"enabled": false}` and sends nothing.
- `AI_MODERATION_WORKER_ENABLED=true` lets the daily Vercel Cron call to
  `/api/cron/ai-moderation` scan recent projects and pending reports. Unset,
  every call, including the manual workflow, answers `{"enabled": false}` and
  writes no flags or triage.
- Vercel Cron calls three organization and hours workers every hour. Each
  authenticates with `CRON_SECRET` and does work only when its own Production
  flags allow it:
  - Organization sheet sync (`/api/cron/organization-sheet-sync`) runs only
    when `ORG_SHEET_SYNC_WORKER_ENABLED=true`. Unset, every call answers 503
    "Sheet sync worker disabled".
  - Organization calendar sync (`/api/cron/organization-calendar-sync`) runs
    unless `ORG_CALENDAR_SYNC_WORKER_ENABLED=false`. Unset means on, so the
    schedule syncs every organization that turned automatic calendar sync on.
    Set to `false`, every call answers 503.
  - Automatic hours publishing (`/api/cron/auto-publish-hours`) runs only when
    `AUTO_PUBLISH_ENABLED=true`. It publishes new sessions only when
    `AUTO_PUBLISH_APPROVED_FROM` is a past UTC instant such as
    `2026-12-01T00:00:00Z`; without it, an enabled pass still sends pending
    certificate email for sessions that were already published.

No Production credential is a valid generic Preview fallback.

Before retiring an encryption key, replace `<active-key-id>` below with the
`ENCRYPTION_KEYRING.activeKeyId` value and run this count-only database check.
It counts legacy ciphertext, `v2:` ciphertext written under a retained key,
and live Google OAuth attempts that still need a retained key. All three counts
must be zero. Do not select or log ciphertext values.

```sql
WITH active_key AS (
  SELECT '<active-key-id>'::text AS key_id
)
SELECT
  count(*) FILTER (
    WHERE access_token IS NOT NULL
      AND (
        split_part(access_token, ':', 1) <> 'v2'
        OR split_part(access_token, ':', 2) <> active_key.key_id
      )
  ) AS access_tokens_needing_rotation,
  count(*) FILTER (
    WHERE refresh_token IS NOT NULL
      AND (
        split_part(refresh_token, ':', 1) <> 'v2'
        OR split_part(refresh_token, ':', 2) <> active_key.key_id
      )
  ) AS refresh_tokens_needing_rotation,
  (
    SELECT count(*)
    FROM app_private.google_oauth_attempts AS attempt
    CROSS JOIN active_key AS attempt_active_key
    WHERE attempt.expires_at > now()
      AND attempt.status IN ('pending', 'claimed')
      AND attempt.code_verifier_encrypted <> 'consumed'
      AND (
        split_part(attempt.code_verifier_encrypted, ':', 1) <> 'v2'
        OR split_part(attempt.code_verifier_encrypted, ':', 2) <> attempt_active_key.key_id
      )
  ) AS live_oauth_attempts_needing_retained_key
FROM public.user_calendar_connections
CROSS JOIN active_key;
```

After every `activeKeyId` change, keep the previous key for at least ten minutes.
That wait covers the full Google OAuth attempt lifetime, including an attempt
started immediately before the deployment. Run the count again after the wait.
Remove a retained key or `ENCRYPTION_KEY` only when all three counts are zero.

Synthetic data stays local or in CI unless hosted Development acceptance needs
fictional accounts. That exception may seed only a confirmed non-Production
Supabase branch with the supported synthetic fixture wrapper. It never permits
real chapter rows or a Production target:

```sh
CSF_LOCAL_TEST_PASSWORD='<run-scoped synthetic password>' \
EXPECTED_NON_PRODUCTION_SUPABASE_PROJECT_REF='<target branch project ref>' \
SUPABASE_BRANCH_ID='<target branch UUID>' \
SUPABASE_PARENT_PROJECT_REF='fotdmeakexgrkronxlof' \
bun run csf:seed:hosted-development
```

`SUPABASE_PARENT_PROJECT_REF` names the Supabase parent solely for the read-only
branch metadata lookup; it is expected to be `fotdmeakexgrkronxlof`. The wrapper
still refuses that Production ref as the seed target, verifies both returned API
and database hosts against the separate target branch ref, and removes its
temporary fixture seam in `finally`.

The 1,000-profile hosted load gate uses a separate fixed fixture. Its
provisioner accepts only the `csf-load-fixture` handle, a matching explicit
confirmation, and the configured non-Production Supabase project. It creates
deterministic `.local.test` identities without listing the Auth directory and
prints counts only:

```sh
CSF_HOSTED_LOAD_PASSWORD='<run-scoped synthetic password>' \
CSF_HOSTED_LOAD_PROVISION_CONFIRMATION='provision-hosted-development:<target branch project ref>:csf-load-fixture' \
EXPECTED_NON_PRODUCTION_SUPABASE_PROJECT_REF='<target branch project ref>' \
SUPABASE_SERVICE_ROLE_KEY='<Development-only service key>' \
SUPABASE_URL='https://<target branch project ref>.supabase.co' \
bun run csf:provision:hosted:load-fixtures
```

The manual CSF Development acceptance workflow runs this provisioner only after its
configuration preflight and exact Vercel Preview and Supabase Preview checks.
The following browser load stays on `/organization/csf-load-fixture`. It never
uses the real DVHS organization or real chapter rows.

## Production

`main`, Production Supabase, Production Vercel aliases, live OAuth configuration, and live provider credentials are outside routine cleanup/refactor work.

## Organization event outreach

An organization admin can review an event announcement before queuing it. Every
recipient needs affirmative permission for that organization's event emails.
Members can enroll their verified primary address on the organization profile.
An admin can attest to permission when importing a contact CSV. Previous
attendance, membership, or an unconfirmed import alone grants no permission.

The reviewed list can shrink at confirmation or dispatch. Each delivery checks
the current admin, event availability, visibility, domain restrictions,
recipient eligibility, organization opt-outs, and account email preferences.
An organization queues a mailbox at most once per event. The private import and
campaign records identify who authorized the work. Delivery receipts record
each claim, transport outcome, and supported signed webhook event.

Vercel Cron calls `/api/cron/organization-outreach` every minute with the normal
cron bearer. Enable dispatch with `ORGANIZATION_OUTREACH_WORKER_ENABLED=true`
after environment-specific acceptance. While paused, confirmations can queue
announcements and history reports the paused worker. The worker uses the host
email transport and `ORGANIZATION_EMAIL_FROM` sender. Previews retain the
Development sender-domain and recipient fences documented above. No Resend
contact sync, provider management credential, or new provider topic is required.

The email footer and one-click POST share a per-delivery unsubscribe token.
A GET opens a confirmation form. Voluntary opt-outs survive subsequent imports.
A verified address owner can explicitly enroll again. Signed complaints,
suppressions and bounces block further organization announcements to the
address. Provider acceptance, confirmed delivery, and unknown outcomes have
separate history counts. An expired sending claim or ambiguous provider
response is held for reconciliation. Only definite pre-send failures are
retried, with backoff and a maximum of six attempts.

### Sending cost estimate

Set `OUTREACH_ESTIMATE_USD_CENTS_PER_1000_EMAILS` to the platform's estimated
marginal cost for 1,000 outbound messages, in whole US cents. The organizer's
announcement preview multiplies that rate by its deduplicated eligible audience.
Leaving the rate unset omits the estimate. Stripe billing uses its own price
catalog.
