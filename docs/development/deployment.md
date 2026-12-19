# Deployment boundaries

Feature branches target `development`. Each pull request must pass hosted CI.
Only the merged integration candidate receives the hosted Development deployment
and acceptance run described below. `development` is not Production, and a
ready deployment is not proof that the intended alias, environment variables,
database history, or authenticated journeys are correct.

Promotion from `development` to `main` is a separate release operation. It requires explicit authorization and Production-specific migration, provider, and browser checks. Repository cleanup does not authorize Production database mutation, alias reassignment, or release claims.

Supabase changes follow [the deployment workflow](supabase-deployment.md). Private-plugin changes follow [the two-repository workflow](private-plugins.md).

Permission contractions require the [Development maintenance cutover](development-cutover.md) before the root merge. Its prepare phase proves the maintenance hold; its complete phase accepts only the exact reviewed merge and target catalog. Ordinary hosted acceptance runs afterward and does not provide that ordering.

## Explicit Development builds

Prefix the PR title with `[deploy-development]` to start a Preview build and hosted acceptance when GitHub merges it into Development. The selector also accepts a marked commit subject and the signed CSF integration convention. Vercel reuses the original commit message on redeploy.

For an approved manual Preview build of the current Development revision, set
`LETS_ASSIST_EXPLICIT_DEVELOPMENT_SHA` on that deployment to its full Git SHA.
The build policy accepts it only for `VERCEL_ENV=preview`, branch `development`,
and an exact SHA match. It does not change shared project settings or authorize
Production. The manual CSF maintenance workflow exposes
`build_current_revision` for this recovery path. Its build job uses the protected
Production environment's root-project credential because Development's credential
belongs to the plugin project. The deployment target remains Preview, and the
job requires the environment review before using that credential. It checks the current branch and
project binding, creates one Preview, retains its identity, and waits for that
same deployment before running the usual acceptance gates. A failed or unknown
create outcome must be reconciled before another request. Verify the Preview's Git metadata and Development alias before
starting hosted acceptance. Do not create an empty marker commit to trigger a build.

## App-only Production release

Use `Deploy accepted Production app` when Production already has the exact
schema required by a hosted-accepted application. This path does not require an
external drive, logical export, restore, or a `PRODUCTION_READONLY_URL` secret.
It does not run migrations, change database write controls, approve imports, or
enable CSF workers. The database-cutover workflow remains separate.

The dispatch takes full `release_sha` and `hosted_development_sha` values and
`deploy-app-only:<release SHA>` confirmation. The controller runs from reviewed
`main`; the application checkout uses the explicit release SHA. That SHA must
be reachable from `main`, contain the accepted SHA, and have the identical Git
tree. A workflow-only update does not require another application build in
Development when these application bytes have already passed acceptance.

For the isolated dependency security repair, `Deploy accepted Production app`
also supports a security-only source gate. Set `production_app_sha` to the full
SHA currently served on `lets-assist.com`, leave `hosted_development_sha` and
all waiver fields empty, and enter
`security-only:<Production app SHA>:<release SHA>` as
`security_only_confirmation`. Keep the ordinary
`deploy-app-only:<release SHA>` confirmation. The release SHA must be the
reviewed `main` workflow commit. This path is restricted to the reviewed
dependency, vendored glob replacement, and release-tooling files; application
source, database migrations, private gitlink, and environment settings cannot
change through it. The controller also checks the exact reviewed bytes of the
dependency repair and release workflow. The workflow independently checks the
verifier's exact Git blob before executing it. A later change to an allowed
filename requires its own review; the filename alone does not extend this
exception.

The controller proves the current Production alias points to the exact ready
Git-connected application commit, verifies the Vercel project and GitHub
binding, and requires a successful full CI run on the release SHA. The baseline
must carry a `gitSource` repository ID and commit SHA; a CLI deployment with
only GitHub-looking metadata fails this gate. Full CI
includes the dependency audit, isolated database/browser checks, and the
Production-schema catalog tests. The existing app-only workflow then checks
the live schema, stages the exact security build, verifies its SHA and deep
status/login/protected-route behavior, and promotes only after the old alias
still matches the reviewed baseline. It verifies the public alias and rolls
back to the prior deployment if promotion fails to settle. This alternative
does not claim the authenticated hosted Development journeys or CSF load test
passed; those remain a distinct evidence boundary. No Development history is
reset, and no waiver or local-validation override is accepted in this mode.
The new release SHA starts with CSF workers off. Before a later forward
migration, disable any still-enabled controls on the prior SHA as well as the
new SHA and verify publication leases are drained; the migration transaction
checks every release-control row, not just the publicly served SHA.

A marked Development merge starts the platform hosted acceptance workflow automatically.
Its GitHub environment, `platform-acceptance`, allows only the exact
`development` branch and has no required reviewer. Its two environment secrets
are the Development Supabase service role and the Vercel automation bypass.
The publishable key and project reference come from repository configuration.
It checks the exact Development revision, Vercel deployment, branch alias and
Supabase Preview, then exercises paper attendance against the hosted app with
fictional data. Production requires the successful
`platform-hosted-development-functional` status from that workflow on the
accepted SHA. The accepted commit must be reachable from Development and the
release tree must match it. To retry an already deployed current Development
head, dispatch `platform-hosted-development.yml` from `development` with
`confirmation=attendance-hosted-development:<Development project ref>`.
Full platform CI, database replay, live schema
verification, protected environment review and rollback checks still apply.

Run `CSF hosted Development acceptance` manually for club maintenance, including
member and officer journeys or the optional 100-session load test. The existing
club installation, its workers and its data continue to use their own runtime
controls.

The existing performance-waiver inputs remain compatible for older callers, but
are no longer needed for normal releases. If supplied, their source-bound reason,
actor and run ID are still recorded as `waived, not passed`; they create no
successful status and cannot replace functional acceptance.

### Broader local validation override

Both app-only deployment and reviewed forward migrations also expose
`local_validation_confirmation`, `local_validation_reason` and
`local_validation_evidence`. This is a broader
exception than the performance waiver. Its confirmation is
`deploy-with-local-validation:<release SHA>:<Development SHA>`. The controller
requires a 20–1000 character reason and a GitHub actor with repository write,
maintain, or admin permission. The protected Production environment and separate
Production operation confirmation still apply.

| Mode                      | Hosted acceptance                                          | Remote quality and database replay |
| ------------------------- | ---------------------------------------------------------- | ---------------------------------- |
| Normal                    | Exact trusted successful run                               | Exact trusted successful full run  |
| Performance waiver        | Trusted functional acceptance required; performance waived | Required                           |
| Local validation override | Waived, not passed                                         | Both waived, not passed            |

The local override is an operator attestation. The controller requires a current
exact-candidate evidence receipt and checks the supplied sanitized report bytes.
It does not execute or independently prove the local tests. Do not describe this exception as successful
hosted acceptance. The two waiver modes are mutually exclusive. Neither bypasses
exact source trees and ancestry, Production environment review, schema/catalog
checks, private release verification, deployment identity, rollback safeguards,
or separate worker activation. A forward-migration override still authorizes
only that workflow's reviewed migration suffix, not arbitrary database changes.

For a proposed local override, prepare a sanitized local evidence receipt using
[scripts/production/local-validation-evidence.mjs](../../scripts/production/local-validation-evidence.mjs).
It checks the exact release and accepted SHAs, Git tree, private gitlink,
operator, a repository issue or PR change record, expiry within 24 hours, and
report digests for lint, typecheck, unit, build, database, and browser checks.
Each check must name a zero exit status and finish within the preceding 24-hour
window. Run it from a clean candidate checkout with ignored reports:

```bash
node scripts/production/local-validation-evidence.mjs \
  --file .artifacts/local-validation/receipt.json \
  --reports .artifacts/local-validation \
  --release-sha <full-release-sha> \
  --accepted-sha <full-development-sha> \
  --actor <github-login>
```

The receipt schema is the strict object used in the companion test fixtures.
Each report is `<check-name>.log`; retain only sanitized output. Keep receipts
and reports outside committed source. Include the receipt SHA-256, change-record
URL, expiry, and exact waived gates in the release reason and current release
status. Supply `local_validation_evidence` as a strict JSON envelope with
`receipt` and `reports` fields. `reports` maps each of the six check names to its
sanitized UTF-8 report text. The envelope is limited to 48 KiB and each report to
1–4096 bytes. The controller rejects missing, invalid, changed or expired
reports before it skips any hosted or remote CI check. It compares the evidence
tree and private gitlink with the actual release checkout, not receipt claims.
Normal validation and the narrower performance waiver do not need this input.

After the checker passes, prepare the envelope without publishing it:

```bash
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const dir = ".artifacts/local-validation/";
const receipt = JSON.parse(readFileSync(dir + "receipt.json", "utf8"));
const names = ["lint", "typecheck", "unit", "build", "database", "browser"];
const reports = Object.fromEntries(names.map(name => [name,
  readFileSync(dir + name + ".log", "utf8")]));
writeFileSync(dir + "envelope.json", JSON.stringify({ receipt, reports }));
JS
```

Paste that envelope into `local_validation_evidence` only after reviewing every
report for secrets and real user data. Workflow dispatch inputs and step
environment values can be visible in this public repository. The controller
prints only fixed failures or verified identities and digests; it never prints
the report text. The retained source-verification artifact includes receipt and
envelope hashes, expiry, change record and the explicit operator-attestation
limit. Report-byte checks do not prove who executed tests or turn those reports
into a trusted CI run.

The workflows recheck source, actor permission and evidence freshness before a
Production build, migration application and alias promotion when the local
override is selected. An expired approval stops forward progress. Existing
rollback steps remain available to recover a release that already changed the
alias; the evidence input does not authorize a separate release or worker run.

Before approving the exception, the release owner must inspect the reports,
confirm the exact candidate and explicit Production authorization, and record
why the ordinary hosted gates cannot be used. Let the exception expire after
this operation. A different candidate, expired evidence, failed check, or changed
report requires a new review. Keep `source-verification-<run ID>` linked to the
change record even if later release work fails. Reconcile a failed or cancelled
release before another dispatch; the override is not a retry or recovery bypass.

Before building, the controller verifies the applicable acceptance mode and its
required checks, exact private gitlink, and Vercel project. The
existing Supabase management token uses the read-only query endpoint for ordinary checks.
The final catalog uses the authorized query connection inside an explicit
PostgreSQL `BEGIN READ ONLY` transaction with `search_path` fixed to
`public, extensions`. Catalog deparsing otherwise changes across connection
roles. The fixed catalog query cannot write in this transaction.
Checks compare every migration version and verify the CSF tables, functions,
grants, indexes, constraints, triggers, staff preference RPC, and absence of an
unresolved application write block. A refused query stops the release without
retrying with writes enabled.

The job builds once with Production settings, stages the prebuilt output with
all four CSF workers disabled, and checks the application SHA, environment,
database, deep table reads, login, and protected route authentication. It saves
only deployment IDs and commit identities before moving the public alias. A
failed promotion or public check restores the prior app deployment. No schema
rollback runs. If cancellation prevents verification, inspect the retained
`app-only-release-<run ID>` receipt and verify the alias before another dispatch.
Staged and public-domain machine checks use the existing automation bypass
header. They do not disable the firewall or prove ordinary browser access;
signed-in browser acceptance remains a separate check.

The new release SHA starts with every CSF worker off, even when the previous
release had workers enabled. After the public alias check passes, read the
controls for both SHAs. Restore each previously approved worker through a
separate `enable-production-csf-worker.yml` run against the new, publicly
served SHA, then verify the saved controls and one bounded worker pass. The
communications enable path also requires the exact-release, expiring
[worker monitoring evidence receipt](worker-health.md). Disable remains
available without that receipt. Keep
scheduled post publishing off. Do not call Sheet exports or notifications
healthy from the app release result alone.

This app-only path supersedes the schema-first requirement below only when its
exact live schema checks pass. Database changes still use the separately
reviewed schema workflow. A successful app release does not prove officer
imports or provider delivery.

## Cost-controlled release path

### Reviewed forward migrations

This online path refuses outstanding credential and project-column permission
contractions. Those changes require the reviewed maintenance workflow, because
the previously served app can issue queries the new grants reject. See the
[current maintenance preflight](production-cutover-runbook.md#current-maintenance-preflight).
An evidence override does not waive this ordering requirement. Already-applied
changes can still be reconciled without another mutation.

`Apply accepted forward migrations` accepts the exact reviewed releases in
`scripts/production/reviewed-forward-releases.mjs` and the historical suffixes listed in
`scripts/production/forward-migration-allowlist.mjs`. It accepts
explicit release and hosted-acceptance SHAs, verifies their identical trees and
successful checks, and uses the Production environment's existing management
credential. The controller verifies the complete ledger and applies only the
remaining approved suffix, with its exact ledger entries, in one transaction.
The lock timeout is five seconds. A lost response triggers read-only ledger and
catalog reconciliation, never another write attempt.

This path does not export or restore data, deploy an app, change approvals,
commit imports, or enable workers. It does not replace the recovery workflow
for other schema changes. After its catalog checks pass, use the app-only
workflow with the already accepted application SHA. Controller-only changes
do not require another Development application deployment.

#### Active organization access (749 → 750)

Before the Development merge, use the [protected maintenance workflow for
750](development-cutover.md#organization-and-guest-access-from-749-to-750).
The change removes anonymous access to imported invitation fields and
narrows several staff permissions. The protected workflow verifies the
application and database in order. The following Production instructions
apply only after separate release authorization and hosted acceptance.

750 adds a separate public directory preference. Existing membership rows
keep their prior listing eligibility. New ones must opt in. Managed hidden
memberships stay hidden. This change needs a short table lock and preserves
the staff roster. The account profile editor for this preference depends on
the new column, so deploy the database change before the app.

750 tightens authorization in the database. Current memberships and the
existing removal signature remain compatible with the 749 app. An older UI
can still offer an action that the database now rejects. Inactive staff
and administrators lose access immediately. Admin removal requires another
active administrator. There is no backfill, membership activation, plugin
installation or worker change. The signup count function now uses the same
active membership and staff delegation checks as the project read policy.

Apply the database transition before the new application. It adds a
service-only organization creation operation, a private quota check and
a service-only join that binds the code to the reviewed organization.
The admin notification lookup, guest confirmation and manual attendance
actions also depend on this transition. A previous app can still confirm a
guest on a link visit. Check email previews before restoring an older app.
The feedback inbox reads private admin decisions only after this migration.
Earlier review labels are author-editable, so
the new inbox starts those submissions in Pending. The migration preserves
all original submissions. Use the new admin queue for reviews after the
upgrade. Decisions made in an older app will not carry over.

The older app can still use the existing RLS path. Only the new operation
creates the organization and founding membership atomically. The trusted
member triggers restore profile protection on exit and allow the existing
account cleanup transaction to remove applications. Retain the account
deletion preflight and ownership handoff.

1. For an authorized release, verify the same tree and exact private gitlink
   on accepted hosted Development and the release SHA. Require full release
   CI, open request writes, the complete 749 inventory and SQL receipts,
   idle publication leases and disabled CSF controls. Record the previous
   deployment identity and worker settings.
2. Use **Apply accepted forward migrations** with the release and hosted
   Development SHAs and `apply-forward-migrations:<release SHA>`. The
   transaction checks the predecessor again under lock. Policy and view
   changes can briefly queue reads. The suffix limits lock waits to one
   second and each statement to five seconds. A timeout rolls back. Check
   for long transactions and retry in a quieter window. For an ambiguous
   commit, reconcile the exact ledger, SQL and catalog read-only first.
3. Verify [750 and all 36 catalog changes](../../scripts/production/final-schema-manifest.md#reviewed-750-catalog).
   An already accepted 750 needs no migration write. Use **Deploy accepted
   Production app** with the same SHAs and `deploy-app-only:<release SHA>`.
   Confirm deployment identity, smoke checks, public directory counts
   and active administrator access using approved fixtures. Restore only
   previously enabled workers through the audited workflow.

An alias restore retains the stricter database policies. Keep 750 in place
and forward-fix any incompatible screen or error handling. Never re-enable
inactive access to unblock a request. An older 749 ledger cannot pass the
app-only controller against a 750 database.

#### Linked project files (748 → 749)

749 does not contract access used by the 748 app. The disposable rehearsal
proves that an organizer can insert both kinds of file on 748, and that
targeted reads, replacements and deletes affect zero rows there. On 749
the same account can read and remove its detached uploads. Replacement
still affects zero rows. The existing editor uses insert without upsert.
Ordinary hosted Development acceptance applies to this compatible change.

1. Confirm the release tree and private gitlink match accepted hosted
   Development, full release CI has passed and the previous app is recorded.
   Require the complete 748 catalog, the classifier and six 748 SQL receipts,
   open request writes, disabled CSF controls and idle publication leases.
   Record the worker settings. Reconcile differences through the audited
   worker workflow before migrating.
2. Choose a low-traffic period. Use **Apply accepted forward migrations** on `main` with the release SHA,
   hosted Development SHA and `apply-forward-migrations:<release SHA>`.
   The controller rehearses 748 read-only, locks and rechecks it, then applies
   one migration in a single transaction. It checks the file guard and exact
   21-policy Storage contract before commit. A lost receipt requires ledger,
   SQL and catalog reconciliation. An already complete 749 needs no write.
3. Confirm 749 and run **Deploy accepted Production app** with those same
   SHAs and `deploy-app-only:<release SHA>`. Check the alias, smoke results
   and deployment identity. Restore only workers previously enabled, using
   their audited controls. Keep notification and billing settings unchanged.

Changing the policies on `storage.objects` can briefly queue reads and writes
across all buckets. Immediately before the 749 DDL, the controller limits each
lock acquisition to one second and each statement to five seconds. The lock
is held through the final catalog check and commit. These are per-operation
limits. In two December 15 isolated rehearsals, the final check took 100–101 ms
in a separate read-only transaction and the complete migration took 223 ms
including client startup. Measure again with `bun run check:release-db`.
Hosted timings may differ. If a timeout occurs, reconcile the ledger and
catalog before choosing a quieter retry window.

The app workflow can restore the previous alias **during the same run** if
promotion fails to settle. It verifies the alias still points to one of the
two recorded deployments. Compare `app-only-release-<run ID>` with the live
alias and public release identity before retrying. After the workflow ends,
use the incident recovery process for an alias intervention or ship a
corrected app through the normal 749 checks. Do not submit the old 748
commit (`4c37ecd5`) to the app-only workflow on a 749 database. Its ledger
check will refuse the deployment.

An alias restore leaves 749 in place. The previous app uploads new objects
without overwriting an existing key. Its early removal request can be
refused while the project still links the file. A later detach can leave
an accessible original. Use the corrected editor after promotion and
investigate unconfirmed removals by project identity. Never delete an object
by filename alone or run bulk cleanup as part of deployment.

For public health checks, verify the HTTP status, release SHA and check
states on `/api/status`. Deep checks use bounded HEAD requests with a shared
five-second database deadline. The compatibility field
`projectsCountApprox` is always null. A passing check confirms reachability
and does not report row totals or prove an authenticated workflow.

#### Admin and hours release (742 → 748)

1. Require hosted Development acceptance, full release CI and the exact
   matching source tree and private gitlink. Record the currently served app
   and the Production worker settings before deployment. Check the 742 ledger,
   classifier receipt and open request writes. All CSF controls must be off
   and publication leases idle. A change from the expected posture requires
   reconciliation through the worker workflow before applying any migrations.
2. Run **Apply accepted forward migrations** from `main` with the release and
   hosted Development SHAs and `apply-forward-migrations:<release SHA>`.
   The controller rehearses the predecessor catalog in a read-only transaction
   on the same connection role and search path used for DDL. It checks the
   locked predecessor, applies all six migrations and verifies the target
   before commit. An already complete 748 ledger is verified without a write.
   Partial ledgers are refused. Preserve the receipt and investigate any
   drift or uncertain result before another dispatch.
3. Verify 748 and its six SQL receipts before running **Deploy accepted
   Production app** with those same SHAs and `deploy-app-only:<release SHA>`.
   Confirm the production alias, smoke checks and deployment receipt. Keep
   sandbox billing and optional outreach, AI and paper notification dispatch
   in their separately approved states. A cron schedule does not establish
   delivery. Do not trigger worker runs as a smoke test.
4. If promotion fails, the prior app can serve the new schema. Its five-key
   hours claim omits only the `outsideSchedule` counter, so held sessions
   remain protected but that count is invisible to older monitoring. The new
   app uses the six-key v2 contract. Never use either mutating claim RPC as a
   schema cache probe. Inspect the next natural hourly worker result, verify
   its heartbeat separately and fix forward without rewriting the ledger.
   Reconcile CSF controls with the recorded pre-release state using the
   release-scoped workflow. A previously disabled worker stays disabled.

#### Hours classifier after organization permissions (741 → 742)

Finish the scoped 741 release first and retain its successful Production run ID.
The existing **Apply accepted forward migrations** workflow has a separate mode
for the service-only `claim_due_hours_publications` replacement. It compares
the completed permission release's logged owner to the reopened database marker,
checks all 741 versions and their catalog, and appends one reviewed SQL file.
The new function, its grants, the exact ledger record and the target catalog
check share one PostgreSQL transaction. Membership remains open.

Dispatch the workflow on current `main` with these inputs:

| Input                         | Value                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `release_sha`                 | Exact current `main` SHA containing the 742 migration and matching app                                                          |
| `hosted_development_sha`      | Accepted Development SHA with the identical tree, full CI and hosted platform acceptance                                        |
| `production_confirmation`     | `apply-hours-classifier-742:<main SHA>`                                                                                         |
| `completed_741_run`           | First-attempt successful **Deploy Production Release** run whose scoped job ran the cutover and confirmed completion            |
| `managed_backup_inserted_at`  | Exact timestamp of the accepted completed Production physical backup                                                            |
| `managed_backup_confirmation` | `managed-backup-accepted:<main SHA>:<backup record SHA-256>` from the [managed-backup procedure](production-cutover-runbook.md) |

Leave the legacy hotfix and waiver inputs empty. The protected Production job
revalidates the active main SHA, reviewer and named recovery point. An
interrupted call reads back the ledger, migration bytes and complete catalog.
An exact 742 retry records `already-applied`. An unverified outcome requires
investigation before a fresh dispatch. For a committed change, recover forward.

After the workflow reports `verified-742`, dispatch **Deploy accepted Production
app** with the same accepted source and its normal `deploy-app-only:<main SHA>`
confirmation. Its read-only schema gate checks the persisted classifier
migration and reopened 741 receipt before staging. Verify the first scheduled
hours response and its counts separately from application deployment.

Build and test feature work locally. Keep related fixes on worktrees or local
branches until one release candidate is ready. The root repository uses one
integration pull request into `development`, followed by one Production pull
request from `development` into `main`. Merge that Production pull request with
a merge commit so the hosted-accepted Development SHA remains an ancestor of
`main` and the resulting tree stays identical. Squash and rebase promotion are
not supported by the Production schema gate. If the private plugin changes,
merge one private integration pull request first and update its exact gitlink
in the root integration pull request.

The schedule in `vercel.json` is authoritative. The 13 scheduled routes use UTC.
The four CSF workers and organization outreach run each minute. Recurring
project generation runs at 01:10 and 13:10. Account exports run every five
minutes. Organization calendar sync, project feedback, organization sheet
sync and automatic hours run hourly at minutes 12, 17, 27 and 42 respectively.
Paper signup notifications run at minutes 3, 13, 23, 33, 43 and 53, and AI
moderation runs daily at 04:05.

A scheduled invocation still needs authorization and the relevant worker
settings in [environments](environments.md). In particular, keep
`ORGANIZATION_OUTREACH_WORKER_ENABLED`, `PAPER_SIGNUP_NOTIFICATION_WORKER_ENABLED`
and `AI_MODERATION_WORKER_ENABLED` disabled until their separate rollout.
Read `organizationOutreach`, `paperSignupNotifications` and `aiModeration`
in the `workers` details of `/api/status?deep=0` without invoking a cron route.
These booleans describe configuration only. Check run receipts independently.
Check queue and delivery states as described in [account exports](account-exports.md)
before promotion. Do not replay legacy or uncertain sends. Waiver cleanup,
anonymous cleanup and paper-scan cleanup remain outside the automatic schedule.
Enabling additional jobs requires separate review.

Vercel Git deployment is enabled only for `development`. It is disabled for
feature branches and `main`. The repository-owned ignored-build command applies
a second check:

- `main` never builds from a Git push. The protected Production workflow owns
  the one schema-first application release.
- `development` builds when the final commit subject contains
  `[deploy-development]`, the default GitHub merge message includes a PR
  title starting with `[deploy-development] `, or GitHub merges a branch
  named `codex/csf-integration-*` with its default message.
- Ordinary `development` commits and feature branches skip dependency install
  and application build.

GitHub's default merge message places the PR title on the third line, after
a blank line. The selector ignores markers elsewhere in the body. For
squash, rebase or custom merge messages, put `[deploy-development]` in the
final commit subject. Hosted acceptance uses the same rule, so one
Development build and one acceptance run cover the exact release SHA. Manual
acceptance dispatches may check a SHA that already has a successful Vercel
status. They do not create another deployment.

The Production pull request must still use a merge commit. Its merge creates no
Vercel deployment. The protected workflow verifies the accepted Development
ancestry and tree, confirms the Vercel project and Production Branch, stages one exact-SHA build on Vercel using its stored Production environment,
and waits for that deployment to become ready. Write-only secrets stay on Vercel.
The static maintenance artifact still uses a prebuilt CLI deployment. Before it pushes the schema, the workflow stages the exact prebuilt
application without moving domains, proves its embedded SHA, blocks application
writes, promotes the verified maintenance deployment, and verifies the
Production alias. It then applies and verifies the database migrations and
checks the staged application's environment, database, and deep table reads.
The workflow promotes that application,
verifies that `lets-assist.com` points to its deployment id, and only then
reopens application writes.

Do not re-run a failed or cancelled Production workflow. Recovery receipts bind
to one run attempt, so later attempts stop before provider access. The separate
failed-release workflow requires Production Environment approval, keeps writes
blocked, and restores the verified maintenance deployment. Start a fresh
Production dispatch only after that reconciliation succeeds.

Do not open a new pull request or push a release marker for each fix. Amend the
same local candidate, run focused checks as it changes, then run the full local
gate once before the integration pull request. Production still requires its
separate migration, provider, and browser gates.

Speed Insights Plus is a Vercel account subscription, not a repository flag.
The application keeps the Vercel-only Speed Insights client so the free project
telemetry boundary remains intact. Turning Plus on or off must not require a
source commit or deployment.
