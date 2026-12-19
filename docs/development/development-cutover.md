# Development maintenance cutover

Use the `cutover_phase` entry in the existing **CSF hosted Development acceptance** workflow for a reviewed root change that contracts database permissions. Migrations 700 and 702 require this ordering because the existing application can lose access before its replacement is ready. Ordinary hosted acceptance verifies a deployed result; it does not order the application and database deployment.

The coordinator supports inspection, `bootstrap`, `pause-cron`, `resume-cron`, `prepare`, `complete` and `recover`. The separately confirmed bootstrap installs only the accepted request guard from the exact 687-migration baseline, producing ledger 688. The other phases never apply migrations or merge a pull request. Supabase's connected persistent Development branch applies the reviewed suffix after the separately approved root merge. Turning off automatic branch creation does not stop that persistent branch's deployment workflow.

## Fixed targets and prerequisites

The controller accepts only repository `riddhimanrana/lets-assist`, Supabase project `ocbuygudvarsuxijxhau`, the root Vercel project `prj_XUDpEktrouxF4dc2VGMegoL00dlE` in team `team_CjhwP5Wl7iAhbDrSFJRFxJjE`, and domain `dev.lets-assist.com`. It leaves Production bindings and controllers unchanged.

Before an operator runs it:

- Configure required reviewers on the GitHub `development` environment. The controller verifies both the configured gate and this run's approved environment review. It follows the configured self-review policy and does not require a second owner account.
- Provide that environment's `DEVELOPMENT_DATABASE_URL`, server key, Vercel credential and automation bypass. The database URL must identify the fixed Development database and a database owner that can set the fixed `authenticator` maintenance flag and observe request transactions. The controller keeps credentials out of arguments, receipts and logs. This owner credential has broader authority than the fixed SQL permits.
- Verify that the Development Vercel credential can access the root project. An existing credential for a plugin project is insufficient. The controller restricts every request to the fixed project and team; that does not prove the provider token itself has project-only permissions. Keep any broader team credential confined to the trusted controller step.
- Supply the existing Development publishable key, `SUPABASE_PROJECT_ID`, canonical `SUPABASE_URL`, root project ID and team ID. No Production environment credential is borrowed.
- Before preparation, finish signed private-release integration, accepted catalog metadata and the release checks. Every migration file must match its committed digest and the entire target must have an accepted catalog. An unapproved future publication migration stops preparation before provider mutation. Bootstrap validates only the accepted 687/688 prefix and never applies or approves later files.
- Stop the five CSF release controls: workbook refresh, import commit, communications, scheduled post publication and publication notifications. Drain active database cron runs and publication leases. Bootstrap pauses the three reviewed database jobs after verifying the exact 687/688 ledger, catalog, worker posture and cron inventory. It refuses other jobs, changed commands or ownership. Preparation verifies that every job remains stopped.
- Hold Auth and Storage administration, external API writers and external schedulers. Include data exports, project cancellation, feedback, recurrence, moderation, cleanup, paper notifications, organization calendars and organization Sheets. The PostgREST request guard does not block these other channels. The required `external-writers-stopped:<candidate SHA>` confirmation records the approving operator's attestation, not independently measured provider state.

Protected inspection [39356949691](https://github.com/riddhimanrana/lets-assist/actions/runs/39356949691) succeeded on October 20, 2026. The existing Development credential reached the fixed database, verified its accepted 729-migration history and passed a zero-row Data API GET. Four cron jobs were active; no cron run, enabled CSF control or publication lease was active. This clears the earlier credential blocker. External-writer shutdown, reviewed cron pause and preparation remain required. Inspection does not establish maintenance readiness or a hosted cutover.

## Inspect before maintenance

The fixed Development coordinator selects the shared Session pooler before any
SQL when the configured URI names its direct database endpoint. Supabase Connect
verified `aws-0-us-west-1.pooler.supabase.com:5432` for this branch on October 19, 2026. The tenant username is `postgres.ocbuygudvarsuxijxhau`. The job retains the
existing password and TLS mode inside its original protected environment. No
stored credential, permission or provider setting changes. Already configured
pooler URIs remain unchanged. Transport selection does not retry SQL and retains
the fixed project, source, review, catalog and maintenance gates.

Before opening a maintenance window, dispatch the same protected workflow from
the exact reviewed candidate with `cutover_phase=inspect`, its full SHA and PR
number, and `confirmation=cutover-development:inspect:<candidate SHA>`. Leave
the receipt-run and external-writer confirmation empty. Inspection retains the
configured environment review and exact source checks. It only reads the fixed
Vercel project, domain, current application, Development database catalog and
worker counts, reads the current application worker mode and eleven effective
boolean flags through an authenticated status GET, then makes a zero-row Data
API GET. The status read uses the already configured protected credential and
retains only source/mode/flag metadata. Enabled flags remain visible; inspection
does not claim a hold or change worker state. It changes no Vercel or
database state and does not claim an external writer hold. Its retained
`inspected` or `inspection-stopped` receipt cannot authorize preparation,
completion or a merge. Use this result to diagnose current project/team or
credential capability before pausing jobs.

The Development coordinator also recognizes the exact reviewed 729-migration
Development history before the combined 740 target. Both ordered ledger digests
and the accepted catalog remain mandatory. That history is not an ordered
prefix of the combined tree; this Development-only recognition changes no
Production ledger selection or maintenance posture check. Target verification
still requires the complete combined ledger.

## Organization and guest access from 749 to 750

Migration 750 restricts invitation reads, including the anonymous projection,
and requires active membership for several existing permissions. Use this
protected workflow before merging the [platform change](product-experience.md).
Keep an unmarked two-parent merge for this path. The completion controller
creates and verifies the application preview. Follow the separate hosted
acceptance step after completion.

1. Run the local [upgrade rehearsal](testing.md) and full integration checks.
   Verify the exact candidate on a `codex/` branch, the merged private
   gitlink, the fixed maintenance branch described below and the configured
   environment review. Use the **inspect** phase. Expect the full 749 ledger
   and catalog. The request guard already exists. Skip bootstrap.
2. After the operators have actually stopped external writes, follow the
   four-job procedure below. This transition accepts the same four job
   definitions on the exact 749 source and the reviewed 750 target. A receipt
   from a different ledger cannot restore the jobs. Preserve the pause
   receipt for an abort before preparation.
3. Prepare under the same external hold. Before creating a deployment the
   controller rechecks the prior catalog, workers and leases. Check the fresh
   guard response and the maintenance alias. Review the prepared receipt
   before merging. Keep the maintenance window within four hours.
4. Complete only after the merged Development database reaches 750. The
   controller verifies the [750 catalog](../../scripts/production/final-schema-manifest.md#reviewed-750-catalog)
   and restores only retention after verifying the new app. Use the recovery
   procedure below for an interrupted cutover. Check the held alias and
   separately approve restoring other jobs and the usual domain binding.

The original shared maintenance controller stays pinned to its historical
files. For Development 750 the controller verifies all migration bytes
against the reviewed forward release. It performs no migration write.
Local tests cover a stale ledger, changed SQL, a live worker, an invalid
receipt and restoration on a disposable database. They cannot establish
that external writers are stopped or that a hosted deployment is ready.

## Pause the existing 729 database jobs

The exact 729 history already contains the request guard. Do not bootstrap it
again. Its four-job inventory needs the separate protected `pause-cron` phase
before preparation. Dispatch from the reviewed candidate branch with its full
SHA and root PR, `confirmation=cutover-development:pause-cron:<candidate SHA>`,
and `external_writers_confirmation=external-writers-stopped:<candidate SHA>`.
Leave the receipt-run input empty. This confirmation must describe a real
operator hold, not a planned hold.

The operation binds the accepted 729 ledger and complete 740 target, verifies
the unchanged Development application and inactive request fence, and records
every original job ID and active flag before mutation. Exactly four job names,
owners, databases, schedules and command hashes must match. Only
`cron.alter_job` changes their active flags. No direct update of `cron.job` is
used. The transaction repeats its ledger, catalog, worker, lease and exact
inventory guards before and after those changes. Fresh readback must show all
jobs paused and running work drained before the receipt says `cron-paused`.
The operation changes no alias, request fence, membership or migration.

During this Development hold, automatic check-ins, check-outs and project
status processing pause, as does cron history retention. Manual Auth/Storage
administration, API writers and external schedulers must be held by their
operators for the release window, at most four hours. The five CSF release
controls were already disabled at inspection. Vercel's scheduled cron invokes
the [Production deployment URL](https://vercel.com/docs/cron-jobs), so disabling
that project scheduler would affect Production and is outside this Development
operation. Auth/Storage and manually invoked Development writers still need
an explicit owner hold; the controller cannot infer one from disabled CSF
controls.

If preparation is abandoned before it changes the application, dispatch
`resume-cron` from the same candidate with the original pause run in
`cutover_receipt_run`, the candidate-bound resume confirmation and a renewed
external-writer attestation. It verifies that immutable artifact, original
Development base, candidate tree, alias, accepted ledger and inactive request
fence. It restores only the recorded active flags. A changed job, mixed flag
state, alias or application stops restoration. Already restored original flags
are verified without another mutation. An expired pause receipt may support
this abort restoration only with fresh protected review and unchanged source
and provider state; it does not renew release approval.

A lost response leaves an unproven receipt and never triggers a SQL retry or
automatic resume. Reconcile the original artifact and fresh provider state.
Once preparation has changed the domain or request fence, `resume-cron`
refuses the operation. Use the existing maintenance recovery path, which keeps
writes fenced, rather than resuming jobs around an unfinished cutover.

## Install the request guard before preparation

Dispatch the registered workflow from the exact reviewed `codex/` candidate branch with `development_sha` set to its full SHA, `cutover_phase=bootstrap`, the existing root PR number, and `confirmation=cutover-development:bootstrap:<candidate SHA>`. Supply the external writer confirmation and leave `cutover_receipt_run` empty. This is a separate protected operation from preparation.

Bootstrap verifies the current Development base, exact candidate and approved workflow run. It accepts only the exact published ledger 687 or the same prefix with the reviewed guard already installed. It verifies the prefix migration bytes, accepted catalog and quiescent worker state. A separate transaction pauses only the reviewed attendance and retention cron jobs. The controller records that result and verifies fresh quiescence before installing the guard. An unknown shutdown result stops bootstrap before the schema mutation; the jobs may already be paused. A new protected bootstrap dispatch can reconcile that state. The following atomic mutation installs `20260929051600_application_request_write_fence.sql` and its ledger entry. A later unaccepted migration file cannot enter that mutation.

The guard stays inactive. An exact catalog readback, the bounded legacy request transaction barrier, a fresh zero-row GET and a successful zero-row PATCH must all pass before the receipt says `bootstrapped`. No alias or deployment changes occur. A lost response or barrier failure leaves bootstrap unproven. After reviewing the result, a new bootstrap dispatch can reconcile the exact installed 688 prefix and repeat the barrier and probes; it never removes the migration or applies a second copy.

## Prepare before merging

Dispatch the registered workflow from the exact reviewed `codex/` candidate branch. Set `development_sha` to its full SHA, `cutover_phase=prepare`, the existing root PR number, and `confirmation=cutover-development:prepare:<candidate SHA>`. Set the external writer confirmation above. Leave `cutover_receipt_run` empty.

Preparation verifies the open PR's head, repository, Development base and ancestry. It checks that the existing Development alias serves the current Development head. It stages a static maintenance Preview and records its immutable identity. Then it changes only the Development domain's Git binding from `development` to the fixed `codex/development-maintenance-hold` branch. Vercel binds a domain only to a branch that exists, so that branch is one pinned orphan sentinel commit (`5edf615dcc9d0817680632c0c76f139912cb1f5d`, tree `993f3b25e5f0ac4100840be7ed62458fb7bef69e`) whose sole `vercel.json` disables Git deployments and ignores builds. Every authority check refuses a moved tip, another tree or a parent, and the hold refuses any sentinel deployment that is not canceled or failed, so the held domain cannot follow a deployable build. A refused provider request reports its sanitized error code and message.

Create the sentinel once, before inspection, by pushing exactly `5edf615dcc9d0817680632c0c76f139912cb1f5d:refs/heads/codex/development-maintenance-hold` (the commit's only file is `vercel.json` with `{"git":{"deploymentEnabled":false},"ignoreCommand":"exit 0"}`). Every phase checks it. Never move or delete the branch while the domain is held or a later phase may run; restoring the domain to `development` is a separate reviewed action. The competing-deployment scan covers building, queued and initializing deployments; stale blocked CLI previews are a tracked cleanup before blocked deployments join that scan. It refuses redirects, another domain bound to either branch, and competing Preview deployments that could assign this domain. It verifies the complete paginated inventory and the binding after the change.

Before staging, preparation refuses an existing maintenance deployment for the candidate. Only a preparation run creates a maintenance deployment, and it runs only on a workflow run whose head is the candidate. The scan therefore starts at the candidate's earliest GitHub workflow run, or its earliest Vercel git deployment if that is earlier, less 24 hours. Either record missing, mismatched or truncated stops preparation before any provider change, and the scan keeps its ten-page bound. Preparation therefore depends on the project's existing Vercel git record for pushed candidate commits; a change to the Git deployment pattern or to Vercel's retention of canceled deployments makes preparation refuse until reviewed. This assumes earlier records of the candidate were not deleted from both GitHub and Vercel, including during the read, and that the two clocks agree within the margin. Completion still scans from the preparation receipt's creation time, and recovery reuses the recorded deployment. A full-history reconciliation is separate evidence for a specific run, not a property of the algorithm.

The controller enables the Development PostgREST request guard and sends a fresh zero-row PATCH that must fail with SQLSTATE `25006`. It then waits for the exact active authenticator transactions observed after that runtime proof, without terminating pooled or listener connections. The controller verifies the complete accepted baseline ledger, object catalog and maintenance posture, assigns the recorded maintenance deployment to the fixed domain and verifies its candidate/run marker. The immutable workflow artifact contains a sanitized `prepared` receipt with a four-hour completion window.

Do not merge until that receipt and the actual provider readbacks have been reviewed. The parent release operation owns the merge. Use a normal two-parent merge with the exact recorded Development base and candidate as its parents, and an identical candidate tree. A squash, changed base or extra tree change requires a new review. Prefer an unmarked merge message so the ordinary Vercel build policy does not start an unnecessary automatic build. The verified reserved domain binding provides the alias hold even if a separate Preview is created.

## Complete from the reviewed Development merge

Wait for Supabase's exact Development check to succeed for the merged SHA. Then dispatch the same registered workflow from `development`. Keep `development_sha` set to the original prepared candidate SHA, use `cutover_phase=complete`, the same PR number and `cutover_receipt_run` equal to the preparation run. Confirm `cutover-development:complete:<candidate SHA>`.

The event/controller SHA must equal the current Development head and that PR's merge SHA. Both parents and the full tree must match the preparation receipt. This permits the feature branch to be deleted normally after merge while proving that the controller code is unchanged.

The controller downloads the preparation artifact from its exact GitHub run, verifies its archive digest and single receipt file, and rechecks current provider state. It performs one exact target-ledger/catalog check. It does not wait indefinitely for schema application or accept a partial ledger. Only then does it stage the exact merged application Preview with Development database credentials and disabled worker settings. It verifies Vercel's resolved Git metadata, application status, the database and the held domain before promotion.

After the promoted application's readback passes, a catalog-checked transaction restores only `retain-cron-execution-history`. A mismatch rolls back that restoration. Other cron jobs and provider workers stay stopped. Migration `20261009090000` adds `process-project-statuses` after the 687 baseline. Applied during the hold, it stays paused, so project statuses do not advance until that job is restored with the attendance jobs. The controller reopens PostgREST writes and verifies a fresh zero-row mutation. It leaves the domain bound to the reserved branch and reports hosted acceptance as pending.

Run the platform hosted Development workflow for the actual merged SHA. For club-specific maintenance, the separate manual CSF workflow can exercise member and officer journeys or load using `cutover_phase=none` and `build_current_revision=false`. Worker activation and restoration of automatic Development domain delivery require separate reviewed actions. Completion does not claim those actions occurred.

## Failure and recovery

Receipts record known deployment IDs before later actions. Do not rerun a failed workflow attempt. Dispatch `recover` with the latest mutating run's artifact and the same candidate/PR confirmation. Before merge, dispatch from the exact candidate branch. After merge, dispatch from the exact recorded Development merge. Recovery allows an expired receipt only while Development is still the recorded base or exact recorded merge. A newer Development release refuses all mutations.

Recovery first reasserts the fixed database fence and pauses retention if this cutover restored it. It then checks alias ownership before assigning the recorded maintenance page. It never promotes the old application, reopens writes, restores the domain binding to `development`, or overwrites an unrelated alias. A failed probe or stale alias produces an explicit unproven recovery result for operator reconciliation.

If target verification failed before application creation, recover first, then complete using the successful recovery run's artifact once the exact schema is ready. If an application deployment was recorded, a later complete phase reuses and verifies that same deployment. If an earlier deployment exists without a trusted recorded identity, or creation had an unknown outcome, the controller refuses another creation. Resolve that provider state before proceeding. Completion still refuses an expired preparation window; recovery alone does not renew release approval.

The Vercel alias endpoint has no conditional compare-and-swap operation. The controller checks fresh prior state, writes, and verifies authoritative readback. Workflow concurrency serializes this workflow's runs, but cannot lock out another privileged operator or an independent provider integration. Coordinate that external hold during the release. Unexpected alias ownership stops automatic recovery rather than overwriting the other operator's work.

## Local evidence and provider references

Run the focused controller, artifact and workflow tests with:

```sh
node --test scripts/hosted-development/development-cutover.test.mjs \
  scripts/hosted-development/cutover-cron-control.test.mjs \
  scripts/hosted-development/cutover-bootstrap.test.mjs \
  scripts/hosted-development/cutover-artifact.test.mjs \
  scripts/hosted-development/cutover-workflow.test.mjs
```

The SQL mutation proof uses a separate owned fictional stack. It exercises request transaction settling, fresh PostgREST refusal and reopening, exact retention restoration and rollback on catalog drift. Keep its generated receipts in ignored `.artifacts/`; do not substitute them for hosted readbacks.

The supported provider contracts are [Supabase branching](https://supabase.com/docs/guides/deployment/branching), [Vercel project-domain methods](https://github.com/vercel/sdk/blob/main/docs/sdks/projects/README.md), and [GitHub workflow-run review history](https://docs.github.com/en/rest/actions/workflow-runs#get-the-review-history-for-a-workflow-run).

The permanent hook takes a shared transaction advisory lock before reading the fixed role-catalog flag. Flag changes take the exclusive lock in an explicit read-committed transaction. Activation waits for already guarded requests, including reads. A bounded timeout refuses activation without changing the flag. Writable requests must use read-committed isolation; repeatable-read and serializable writes fail closed even outside maintenance because their snapshots can predate a lock wait. Read-only RPCs can retain those isolation levels. Readiness also refuses incompatible served-role or writable RPC defaults.

Bootstrap does not activate maintenance. Its exact 688 readback always runs the legacy transaction barrier, including an already-applied retry after a lost response. Preparation separately proves the fresh runtime refusal and observes prior transactions again before accepting the maintenance state. A barrier timeout leaves the outcome unproven and never removes the installed migration.
