# CI pipeline

`.github/workflows/ci.yml` is the `Code quality` workflow. It produces the one
required status check, `ci-gate`. This page describes its jobs, when each one
runs, how the test suites are split across runners, and the two local commands
that mirror it.

## Delivery loop

Use one task branch from `development` and one integration PR. Run focused tests
while editing, then `bun run check` before pushing. Development PRs run the
short gate. Open one `development` → `main` release PR when the batch is ready:
it automatically runs the full build, unit, database and browser checks on its
exact head SHA. The required `ci-gate` includes all of them, so a separate manual
run cannot fail invisibly behind a green release PR. Do not dispatch a duplicate
full run for that release. Manual dispatch remains for diagnosing a candidate
before promotion; club maintenance and visual audits remain opt-in.

A merge is not a deployment. Hosted Development acceptance and the existing
schema/application release controllers still verify source, catalog and provider
identity. Do not bypass these checks or call live workers to make a release green.

Keep only `main` and `development` long-lived. Delete task branches after proving
their commits are merged. Retire only clean, inactive worktrees; preserve unique
commits and dirty work for review. `git fetch --prune` clears stale remote refs,
and `git worktree prune` clears registrations for already missing directories.
Do not create more PRs for corrections to an open deliverable.

## Job graph

```text
static-checks        \
unit-tests (n/N)      +--> pr-quality or full-quality --+
production-build     /     (the build is full path only) |
                                                         +--> ci-gate
database-validation (n/2) \                                   |
platform-browser (n/4)     +--> db-replay-validation ---------+
                           (full path only)
```

| Job id                 | Check name                     | Runs                                                                                                                                                                                                                                |
| ---------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `static`               | `static-checks`                | Agent and tool audit, dependency audit, formatting, seed safety, lint, plugin and host boundary, plugin application contracts, type check, CI tooling tests. Full releases also test the plugin SDK and signed release integration. |
| `unit`                 | `unit-tests (n/N)`             | One share of the unit tests. Two runners on the short path, three on the full path.                                                                                                                                                 |
| `build`                | `production-build`             | `bun run build`. Full path only.                                                                                                                                                                                                    |
| `quality`              | `pr-quality` or `full-quality` | No repository code. Fails unless `static`, `unit`, and (on the full path) `build` succeeded.                                                                                                                                        |
| `database`             | `database-validation (n/2)`    | Two isolated Supabase migration replay, release catalog, pgTAP, security advisors, volunteer-hours concurrency, fixture seed, and cron auth and shape. Full path only.                                                              |
| `browser`              | `platform-browser (n/4)`       | One isolated Supabase stack per runner, seeded the same way, then one quarter of the platform Playwright suite. Full path only.                                                                                                     |
| `db-replay-validation` | `db-replay-validation`         | No repository code. Fails unless `database` and every `browser` shard succeeded. Full path only.                                                                                                                                    |
| `ci-gate`              | `ci-gate`                      | No repository code. Needs every job above and checks each result.                                                                                                                                                                   |

Every job that checks out code repeats the same opening steps: require the
private submodule key, check out the root, check out the exact private gitlink
with `persist-credentials: false`, and run `plugin:submodules:check:strict`
before any other repository command.

`full-quality` and `db-replay-validation` are the two check names that release
verification reads (`scripts/production/app-release-checks.mjs`). Each used to
be one job. Each is now a summary that succeeds only when every job behind it
succeeded, so a release still requires the same work.

`ci-gate` accepts two results and nothing else. A job that applies to the event
must be `success`. A job that does not apply must be `skipped`. A failed job, a
cancelled job, or a full-path job that was skipped on the full path fails the
gate. `scripts/ci/pipeline-mode.test.mjs` fails if a job is added to the
workflow without being added to the gate.

## What runs when

| Event                                  | Path  | Jobs                                                                                     |
| -------------------------------------- | ----- | ---------------------------------------------------------------------------------------- |
| Development PR (not a draft)           | Short | `static`, `unit` (2 shards), `quality` as `pr-quality`, `ci-gate`                        |
| Production release PR                  | Full  | Build, full units, two isolated SQL shards, four browser shards, required aggregate gate |
| Draft pull request                     | None  | Every job is skipped, as before                                                          |
| Queued merge (`merge_group`)           | Short | The same jobs as a pull request                                                          |
| `workflow_dispatch`                    | Full  | Platform jobs. `unit` uses 3 shards and `quality` reports as `full-quality`              |
| `workflow_call` (Production preflight) | Full  | The same as a manual dispatch                                                            |

The workflow has no `push` trigger. A merge to `development` or `main` does not
start it. The full path runs automatically on a Production release PR, on an explicit
candidate rehearsal, or when `deploy-schema.yml` calls it.

A queued merge takes the short path on purpose. The queue tests the commit that
would land, so the short gate proves the merged result still passes what the
pull request passed. The full path is a release decision that runs once on the
integrated candidate. Its check is named `pr-quality` so release verification
cannot read a queued short run as a full one. On a queued merge the affected
unit tests compare against `github.event.merge_group.base_sha`, and the private
plugin branch is taken from the queue ref because a queued merge has no
`base_ref`.

The `merge_group` trigger does nothing until the merge queue is enabled in the
repository settings. That setting is not part of this change.

## How sharding works

### Unit tests

`scripts/run-tests.mjs` accepts `--shard=<index>/<total>`. It builds the full
inventory for the invocation, removes duplicates, sorts it by code unit (never
by locale), and gives each shard the files whose position is congruent to its
index. The shards are disjoint and together cover the inventory, whatever order
discovery returned the files in. Shard sizes differ by at most one file.

A shard changes which files run and nothing else. A file in a named group still
runs with that group's arguments. An ordinary file still runs in the shared
batch with the `server-only` preload. A file that calls `mock.module` still gets
its own Bun process. Independent mock and DOM tests run on up to four workers
per shard, using half the available CPUs by default. Set
`LETS_ASSIST_TEST_WORKERS=1` to run them sequentially. Named safety groups,
filesystem harnesses and ordinary batches retain their existing order.

- `bun run test --shard=2/3` runs the second third of the full suite.
- `bun run test:affected <base-sha> --shard=1/2` runs half of the affected set.
- Add `--list` to `node scripts/run-tests.mjs` to print the files instead of
  running them.

An invalid value such as `0/2`, `3/2`, or `--shard 1/2` is rejected. A run that
discovers no test files still fails, sharded or not. A shard with nothing to run
because there are fewer files than shards logs that and passes.

The workflow passes `${{ matrix.shard }}/${{ strategy.job-total }}`, so the
total can never disagree with the number of runners.

### Browser tests

The `browser` job runs `bun run test:e2e:platform --shard=<n>/4`. Each runner owns a separate Supabase stack with a copy of the shared fictional seed and one compiled platform server. It covers landing, paper attendance, and the account, calendar, hours, and project flows that use these fixtures. Each shard runs one worker and stops its stack after the tests.

The full unit suite includes root code and public host/plugin contracts. Pull requests that change the private gitlink or club test tooling also run private plugin units. To rehearse the standalone club app, select `csf_maintenance` on a manual `Code quality` run. This adds the club package build, private unit tests, workflow and scale fixtures, points-first controller rehearsal, and the four-shard club browser suite. The default platform browser run starts only the platform server.

## Local commands

### `bun run check` (also `bun run ci:preflight`)

Runs the pull request gate on your machine. It reads the step list from
`ci.yml`, so it cannot drift from the workflow. It evaluates the workflow's own
conditions for a pull request, expands the shard matrix, and prints which steps
it skipped because they need a runner: checkouts, tool setup, the secret check,
the `apt` install, and the result summaries.

Commands that several jobs share (the strict gitlink check and the dependency
install) run once, first. After that each job is a lane. Lanes run side by side
as they do in CI. Steps inside a lane run in workflow order. The unit shards
share your working tree, so they run one after another.

It prints one line per step with the result and the time, prints the last 40
lines (up to 64 KiB) of any failed step, streams logs to `.artifacts/ci-preflight/`,
and exits non-zero if any step failed.

- `--base <sha-or-ref>` sets the base for the affected-test step. The default is
  the merge base with `origin/development`. Nothing is fetched.
- `--serial` runs the lanes one after another and uses one isolated test worker.
- `--list` prints the plan without running it.

Local selection includes committed changes, staged files, edits and non-ignored
new files. CI compares the exact base to the checkout under test. The local
dependency audit contacts the package registry. Install `ripgrep` before running
the local checks.

Both database shards check the clean catalog before fixtures and run their own
pgTAP partition. Shard one also captures the schema metadata and runs advisors.
The retained metadata is for review only and cannot approve a release.

### `bun run ci:pins`

Reports every hand-maintained pin that is out of date, so one run shows
everything that would fail a push.

It treats two kinds of pin differently.

`bun run ci:pins --write` regenerates the host build surface and appends new
migration byte hashes to `scripts/production/post-cutover-digests.mjs`.
The migration 741 cutover still authenticates the frozen `migration-digests.mjs`.
A mismatched recorded digest fails validation. Neither ledger grants permission
to deploy a new migration.

Review pins record that a person looked at something. The command never writes
them. For each stale one it prints the file, the value recorded now, the value
the tree calls for, and the document that says what the review must cover:

- the advisory exception hashes in `scripts/security/braces-exception.mjs`
  ([dependency security](dependency-security.md));
- the accepted release catalog in `scripts/production/app-release-catalog.mjs`
  (`scripts/production/final-schema-manifest.md`);
- the complete ordered migration source and predecessor for a registered
  forward release in `scripts/production/reviewed-forward-releases.mjs`
  ([upgrading a disposable database](testing.md));
- the source maintainability baseline in
  `scripts/source-maintainability-baseline.json`
  ([source maintenance](source-maintenance.md)).

The command exits non-zero while anything is stale.

`scripts/run-tests.mjs` is one of the files the advisory exception pins, because
it passes glob patterns to a package that depends on `braces`. Any edit to it,
including the shard option, changes its hash and needs that review.

## Caching

No cache step is in the workflow yet. Caching needs `actions/cache`, which no
workflow in this repository uses, so there is no reviewed commit to pin it to.
The inputs are ready for it:

- `bun run typecheck` writes its incremental state to
  `.artifacts/typescript/tsconfig.tsbuildinfo`. It reports the same diagnostics
  as a non-incremental run, including an error caused by a change in a file the
  failing file imports.
- `bun run format:check` already keeps its cache in `.artifacts/prettier/.cache`.
- Playwright downloads Chromium to `~/.cache/ms-playwright`. Key that cache on
  the `@playwright/test` version in `bun.lock`.

ESLint's cache was left off. Its results are stored per file, and one enabled
rule (`@next/next/no-html-link-for-pages`) reads other files, so a cached pass
could outlive the change that should fail it.

`node_modules` is not cached because the frozen install takes a few seconds.
Test results are never cached.

## Not done here

### Maintenance cutover only for permission-contracting migrations

Today a root change that contracts database permissions goes through the
four-phase [Development maintenance cutover](development-cutover.md), and the
choice to use it is made by hand. The proposal is to detect that case
automatically. A check would inspect the migrations a pull request adds and flag
any that revoke a privilege, drop or narrow a policy, or remove a grant that the
deployed application still uses. Only a flagged pull request would require the
cutover. Every other merge would deploy on merge. The detection has to fail
closed: a migration it cannot classify counts as contracting.

### Validating a root and plugin pull request as a pair

A root pull request must point at a commit that is already merged in the plugin
repository, and the plugin repository type checks against the root's
`development`. A change that spans both therefore blocks itself. The proposal is
to let a root pull request whose plugin pointer names a commit on an open plugin
pull request run its checks against that commit, so the two can be validated
together. The merge rule would not change. The root pull request still could not
merge until the pointer names a commit merged in the plugin repository, so the
strict gitlink check stays the last word.

## Bounded v4 feedback delivery proposal

The existing short PR/queue path is already the default for small fixes. Keep it:
repository policy, frozen dependency audits, seed safety, formatting, lint, host
and plugin contracts, typecheck, affected unit groups and the aggregate gate.
Application-only diffs select application groups; tooling, dependency, migration,
configuration and gitlink changes retain all unit groups. Unknown paths must
continue to select broad coverage. Keep mock-sensitive tests in separate Bun
processes.

The October 14 [full run 38498982521](https://github.com/riddhimanrana/lets-assist/actions/runs/38498982521)
passed build, database and every browser shard, then failed optional layout
capture. That optional failure does not justify repeatedly running every full
job during each fixture-allowlist correction. Run focused fixture contracts
while repairing the capture harness, and request the whole audit only when its
own source/fixture review is ready. Do not loosen its network or mutation guards.
For feedback delivery, use the required full candidate gate with
`layout_audit=false`; keep the incomplete visual audit explicitly unaccepted.

After integration, open the authorized `development` → `main` release PR.
It runs full `Code quality` automatically on the exact integrated SHA.
The build includes `bun run perf:routes`, which checks estimated compressed
entry JavaScript for 40 routes against the pinned Next.js build manifests.
These include the directory, joining and invitations, the embedded and
standalone plugin screens, drafts, paper attendance, certificates, profile
settings, trust and feedback review. Interactive plugin panels should
load with the screens that use them. Keep authorization, targeting and data
selection on the server.
To reproduce a failure, run `bun run build` and then `bun run perf:routes`.
Inspect new dependencies and lazy boundaries before raising a budget. Route
size estimates exclude later interactions and cannot measure page speed.
The same check limits the largest font preload total across these routes
to 160 KiB. It counts each file once per page, using its stored size.
Optional display faces load only where their CSS is used.

Reuse immutable successful `full-quality` and
`db-replay-validation` identities only for the same source tree and reviewed
ledger/gitlink. New behavior, migration bytes, dependency changes or a failure
that affects those gates invalidate reuse. Preserve Production preflight,
provenance, exact deployment/alias readbacks, migration/catalog verification,
permission cutover ordering, rollback and protected environment reviews.

A subsequent independent CI optimization can introduce conservative leaf scopes
for presentation-only changes, but first build a tested mapping from changed
paths to native route, component and related domain tests. Fall back to the
existing application groups for shared layouts/providers, authorization, data
writes, import ambiguity and unclassified files. Validate the selector against
an executed coverage matrix before using it to skip a suite. This proposal
changes no current check requirements and does not modify the active points
release.

Production schema releases verify an existing successful full `Code quality` run
for the accepted commit after proving its tree matches the release. They do not
repeat the reusable workflow or start a second database reset. The full run's
isolated database job owns the warn-level security advisor check. A changed
source tree requires fresh evidence. App-only releases retain their separate
build and smoke path.

### Database sharding

Each of two runners replays the complete schema and verifies the catalog before
running its disjoint SQL test set. `scripts/ci/database-shards.mjs` puts the two
slow scale tests on separate runners and balances the remaining files by size.
Every SQL file runs exactly once. Tests remain sequential
inside each owned database, preserving concurrency tests and transaction fixtures.
Only shard 1 runs the additional hours-concurrency, seeded worker and optional
club maintenance suites. The aggregate gate requires both shards. Never parallelize
SQL files against one shared database to save time.

Measured baseline (December 5): the full run took 9m15s; database SQL tests took
5m40s, browser shards 4m39s–6m29s, and the build 2m33s. Sharding is intended to
reduce the database critical path; report the new CI timing before claiming a gain.
