# Source maintenance

The source guard enforces the repository guide: 600 lines for route and
component modules, 800 for service/action modules, and 1,200 for tests.
Generated output and historical migrations remain exempt. The existing
dashboard data-phase allowance is 800 lines.

[`scripts/source-maintainability-baseline.json`](../../scripts/source-maintainability-baseline.json)
lists the exceptions that remain from the reviewed revisions. The guard refuses
growth above each recorded size. Remove an entry as soon as its module fits
the applicable limit. New files receive no allowance.

Split modules around owned behavior with a useful test boundary. Account export
and deletion sections now have separate components and service boundaries.
The public checkout has no remaining file-size exceptions. Project schedules,
roster reads, organization imports, waiver placement and verified email events
have focused modules and regression tests. Keep the public actions and routes
stable. The four remaining allowances belong to the pinned private plugin.
Retire each in that repository when its owning workflow changes.

Run `bun run source:check:organization` and
`bun test scripts/check-source-organization.test.ts`. Both the root checkout and
the exact private gitlink are checked. A private candidate may reduce baseline
entries when integrated after its reviewed merge.
