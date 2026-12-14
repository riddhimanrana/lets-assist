---
name: lets-assist-delivery
description: Use for Let's Assist platform or private-plugin work including branch cleanup, implementation, review, CI failures, integration, testing and Production release preparation. Shared by Claude, Codex, Cursor and Copilot.
---

# Let's Assist delivery

Read `AGENTS.md` and the area-specific documents it links. Use Bun and the pinned toolchain.

## Before editing

Keep only `development` and `main` as long-lived branches in both repositories. Inspect `git status --short --branch`, `git worktree list`, `bun run branches:check` and the open pull requests. Add `--private` to inspect the initialized plugin repository. The audit uses local remote-tracking refs, so refresh origin before relying on its list.

Keep one coherent deliverable on one branch and pull request. Reuse that branch for review and CI fixes. Start new work from current `origin/development` and target `development`. Prefer the existing checkout. Use a separate worktree only when concurrent work needs isolation. Never displace dirty or unique work. Read-only reviewers can inspect the same commit.

## Test and integrate

1. Identify a focused regression and run it with the affected static checks. For an isolated database replay use the run-scoped credentials and instructions in `docs/development/testing.md`.
2. Run `bun run check` before integration. Use `--list` to see the plan or `--serial` to limit concurrency. Find step logs in `.artifacts/ci-preflight/`. For the full local database and platform browser gate use `bun run check:integration` on a fresh isolated stack. It generates a run-scoped fixture password and verifies teardown. Keep raw evidence local.
3. Merge the reviewed pull request after its hosted checks pass. Finish private changes first and update the exact platform gitlink once.
4. Confirm the hosted merge and run `bun run branches:prune` from the integrated checkout. It refreshes origin and prunes only local merged branches without a published counterpart or active worktree. Use `--private` for the plugin repository. Preserve unique commits, dirty trees, active proposals and release branches. Retire clean temporary worktrees after verifying their tips. Report unresolved exceptions.

## Release

With explicit Production authorization, use a separate `development` → `main` release pull request. It runs the full `Code quality` workflow once on the integrated candidate. Avoid duplicate manual runs. Confirm hosted Development acceptance for the exact revision and follow the repository release workflows. Never bypass checks or assume a merge is a deployment. Report local tests, hosted Development, Production and any unverified provider behavior separately.
