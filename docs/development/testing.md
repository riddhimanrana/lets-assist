# Testing and acceptance

Speech and Debate is archived reference code. Its explicit legacy commands remain for historical reproduction, but normal setup, unit discovery, database workflow fixtures and browser gates do not run it. Historical SQL regression tests still protect retained data.

Use the narrowest focused regression first, then expand to the appropriate gate. Mock-sensitive Bun suites run in separate processes because `mock.module` state is global to a process.

## Two commands for normal delivery

Use `bun run check` for the pull request checks. Use `bun run check:integration`
for the clean database replay, project association and all platform browser tests.
The rollback-only project association check runs before seeding and verifies that
moving projects preserves attendance, certificates and queued notices. To repeat
it on a prepared isolated stack, run `bun run db:test:association` with its
validated `CSF_ISOLATED_WORK_DIR`.

`bun run check:integration` creates one isolated Docker stack and a one-run fictional password,
runs the database tests, CSF workflows, access audits, static checks, platform
journeys and no-dispatch cron smoke, then verifies teardown. Its browser suite
includes the two plugin isolation journeys. Install the pinned Supabase CLI,
Docker and Playwright Chromium first. Set `CSF_ISOLATED_APP_PORT` to an
unused app port if the usual one is busy.

For a prepared stack, supply its validated `CSF_ISOLATED_WORK_DIR` and original
`CSF_LOCAL_TEST_PASSWORD`. This mode leaves the stack online and verifies the
existing database. A release still needs a clean replay, build, full unit suite
and hosted acceptance. The shorter `bun run db:test:redesign` continues to run
the two plugin browser checks with a caller-supplied fixture password.

To rehearse the release controllers, run `bun run check:release-db` with Docker,
the pinned Supabase CLI and `psql` available. This optional check creates an
unseeded, isolated 740 database from the committed migration prefix, exercises
the 741, 742, 748, 749 and 750 transactions in order, then verifies competing
file edits, trusted member grants and organization creation with two
PostgreSQL sessions. Two distinct requests compete for the final slot.
Two submissions with the same key must converge on one group, one join
code and one active administrator. Each case requires evidence of real lock
contention. The rehearsal checks the same
organizer's file access on 748, 749 and 750 and compares the aggregate inventory
before linking, after linking and after removal. A deliberately broadened
contact import policy must roll back the 750 transaction. A simulated lost
response after a successful commit must resolve without a second write.
Competing Trusted Member applications must share a single unread alert
and count a repeated submission once. A waiting submission must recheck
reviewer access after another transaction removes it.

On the disposable 749 database the rehearsal also runs the Development
pause and abort SQL. It verifies all four job identities, rejects a stale
snapshot and restores the original active flags. The [hosted
workflow](development-cutover.md#organization-and-guest-access-from-749-to-750)
additionally requires a protected review and an external writer hold.

Run the concurrent attendance checks to verify that checkout cannot move
between retries. Existing directory choices and original feedback text must
survive the upgrade. Author-supplied review labels must still be pending.
The output includes the full
transaction time with client startup and a separate read-only measurement
of the final catalog check. Neither measures the hosted lock duration.
The check removes its own stack and
accepts no database URL, existing work directory or command arguments.
Port 33613 is the default app port. Use `CSF_ISOLATED_APP_PORT` if occupied.
The ordinary integration check tests a clean replay of the entire ledger.

## Delivery stages

1. While coding, run the focused regression for the behavior you changed. Add the relevant static check when the change affects types, lint rules, formatting, dependencies, migrations, or agent configuration.
2. Before updating the integration pull request, run all focused checks for that deliverable locally. `bun run check` runs the Development pull request checks locally and includes uncommitted paths, and `bun run ci:pins` reports every hand-maintained pin that is out of date. The hosted pull-request `ci-gate` remains short and deterministic. See [CI pipeline](ci-pipeline.md).
3. After the coherent candidate is integrated, open the `development` to `main` release PR. Its automatic full `Code quality` run owns the full tests, production build, isolated database replay, and platform browser suites used by release verification.

For club-specific maintenance, dispatch `Code quality` with `csf_maintenance` enabled. Run the separate manual CSF hosted workflow when a club change needs hosted member or officer verification.

Do not use a new pull request as a retry mechanism. Fix a failed local or hosted check on the same branch and update the same pull request.

## Evidence classes

Keep evidence environment- and revision-specific. Record exact counts, SHAs, and run links in the cleanup register or release report produced by that run. Do not copy a dated assertion count into this operating guide because it becomes stale whenever a migration or test lands.

- **Locally verified:** checks run against the exact local worktree and an owned local environment.
- **Hosted Development verified:** checks run against the hosted Development database and exact deployed application SHA.
- **Production verified:** checks run against the served Production revision and Production provider state through the approved read-only or release workflow.

A local pass is not a deployment, a static inventory is not a runtime gate, and hosted database parity does not prove that the matching application SHA is deployed.
For Hosted Development evidence, only checks run against the hosted Development database and exact deployed application SHA belong in this class.
Unless the release report says otherwise, no Production database, application, browser, worker, or provider gate was run.

## Standard commands

- `bun run test:unit` discovers and runs every root `*.test.*` and `*.spec.*` file outside private plugins and browser suites.
- `bun run test:plugins` runs the private plugin unit and security suite.
- `bun run test` runs both of the above through the shared process orchestrator used by CI. Add `--shard=<index>/<total>` to run one deterministic share of the same files in the same process groups.
- `bun run test:db:isolated` replays the isolated CSF database gate.
- `bun run test:e2e:platform` runs the platform browser suite on a prepared isolated stack. `bun run csf:test:e2e` covers the club. Interactive `bun run dev:csf` remains a separate development-mode launcher.

The orchestrator keeps safety-sensitive groups explicit, discovers all remaining root tests, and gives every file containing `mock.module(...)` its own Bun process. Adding a test file therefore adds it to `test:unit` automatically; do not maintain a second hand-curated catch-all list.

## Static gates

- `bun run format:check`
- `bun run lint`
- `bun run typecheck`
- `bun run build`
- `bun run source:check:organization`
- `bun run agent:check`

The pull-request gate runs these static checks, seed safety, dependency audits for every independent lockfile, plugin contract validation, and CI tooling tests. Application changes run platform application and host-plugin unit tests through `bun run test:affected <base-sha>`. Tooling, configuration and dependency changes also exercise the platform harness contracts. Changes to the private gitlink or club-specific test tooling include private unit tests. Documentation-only changes skip that unit pass. Selection is conservative because filesystem and subprocess contracts are not visible in an import graph. The runner isolates global module mocks. Unit processes receive a limited set of operating system and CI settings and skip dotenv loading. Set application configuration explicitly in synthetic fixtures.

Independent application and plugin tests with global mocks or DOM replacements use up to four separate Bun processes. The limit scales with available CPU. The ordinary batch, named safety groups and tool harnesses keep their existing order. `LETS_ASSIST_TEST_WORKERS=1 bun run test` serializes the full unit run. `bun run check --serial` serializes both the local lanes and these test processes. `bun run test --list` lists files without running them.

The disposable PostgreSQL checks need `initdb`, `postgres`, `pg_ctl` and `psql` on the path. Point the shell at a full PostgreSQL installation. Check that the server and cluster tools are installed together if `initdb` reports a version but fails to initialize a test cluster. These tests use a temporary local Unix socket.

`bun run security:audit` audits all dependencies in the root, standalone SDK, and every private package without installing or running package scripts. It requires the exact initialized private checkout. The daily `Dependency security` workflow scans both protected branches even when no pull requests are open. An advisory or registry failure blocks the audit; there are no ignored advisories. See [dependency security](dependency-security.md) for the patch rationale and open upstream blocker.

The production build and database/browser suites run automatically on Production release PRs and remain available through manual or reusable release gates.

## Database and plugin gates

- `bun run db:validate` checks migration filenames, duplicate versions and description comments without accessing a database. Add `--verbose` to list each file.
- `CSF_LOCAL_TEST_PASSWORD="$(openssl rand -hex 28)" bun run db:test:redesign` replays migrations and runs pgTAP, fictional workflows, audits, static checks, plugin browser isolation and local cron checks on a disposable stack.
- `bun run csf:test:workflows`
- `bun run csf:test:scale`
- `bun run csf:test:import:scale`
- `bun run plugin:submodules:check:strict`

`db:validate` does not prove migration replay or database security. Run
`db:test:redesign` for those checks on an owned isolated stack. Validation must
never reset a developer's shared-local database.

## Browser gates

- `bun run plugin:test:isolation` verifies plugin access for anonymous, authenticated and privileged users on a prepared isolated stack.
- `bun run csf:test:e2e`
- `bun run dev:test:cron`
- `bun --no-env-file scripts/local-dev/test-select-scroll.ts` checks the shared Select with compiled app CSS at desktop and phone widths. It covers both alignment modes, pointer scrolling and keyboard selection without a database.

Generated Playwright HTML, traces, screenshots, video, storage state, payloads, and logs belong under ignored `.artifacts/`. Promote only a sanitized, fictional, reviewed gallery to `docs/csf/evidence/`, replacing the previous gallery rather than accumulating copies.

## Synthetic-scale release criteria

These are acceptance targets for a release that claims the corresponding scale, not completed evidence. The `csf:test:scale` command is a 1,000-profile/600-application smoke test with timings but no thresholds. The `csf:test:import:scale` command exercises the real 1,000-row import receipt path in one hundred 10-row batches, replays every request, requires zero duplicate writes and unknown outcomes, and enforces the ten-minute import target. Neither command satisfies any larger tier below.

Measure at least 30 samples after five warmups on documented local or hosted Development hardware, using fictional tenant-isolated data and the production query/route shape.

| Synthetic tenant size | Bounded work                                                                                    | Database query p95 | Route p95 | Concurrency and replay                                            |
| --------------------: | ----------------------------------------------------------------------------------------------- | -----------------: | --------: | ----------------------------------------------------------------- |
|        10,000 records | Keyset pages at most 100 rows; mutation/import batches at most 500; dispatch claims at most 100 |            ≤150 ms |   ≤500 ms | 25 parallel operations; replay every idempotency key three times  |
|       100,000 records | Same bounds; no growing in-memory aggregation or offset walk                                    |            ≤250 ms |   ≤750 ms | 50 parallel operations; replay every idempotency key three times  |
|     1,000,000 records | Same bounds; resumable jobs and backpressure required                                           |            ≤500 ms | ≤1,500 ms | 100 parallel operations; replay every idempotency key three times |

Every tier must also provide:

- `EXPLAIN (ANALYZE, BUFFERS)` for each hot query, with bounded estimates and an organization-leading/index-supported plan. Any sequential scan, disk spill, or sort over unbounded tenant rows requires measured justification.
- Exact pagination completeness with stable tie-breakers; bounded request memory and payload size; no cross-tenant rows.
- Zero duplicate domain transitions, audit events, outbox entries, or effect receipts under concurrency and replay. Lock waits, deadlocks, timeouts, partial failures, and ambiguous provider outcomes must follow the documented retry/error contract.
- Redacted metrics and traces for route/query p50, p95, and p99; rows scanned/returned; page and batch size; queue age; claim/attempt count; lock wait; retry class; bounded error code; and correlation identifiers. No source row, credential, provider payload, or member/student identity may enter logs.

A forward migration plus pgTAP coverage is required before release when a tier exposes a missing tenant-leading index, an unsafe plan, an unenforced tenant/idempotency invariant, or lock/concurrency behavior that the schema must guarantee. A route/service change is required for unbounded pagination, payloads, batching, caches, or retry behavior. Exceeding a latency target blocks the claimed tier until new `EXPLAIN` and runtime evidence demonstrate the fix; changing a target to match a regression is not acceptance.

See [CSF testing and release](../csf/testing-and-release.md) for current residual gaps. Hosted CI and Development preview are separate gates from local success.
