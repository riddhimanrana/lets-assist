---
name: lets-assist-delivery
description: Use when working on Let's Assist or its private plugins to choose the checkout, run checks, repair CI, merge a change, clean up branches, or verify an authorized release. Shared by Claude, Codex, Cursor and Copilot.
---

# Let's Assist delivery

Read [AGENTS.md](../../../AGENTS.md) and the relevant area guide from [the documentation index](../../../docs/README.md). Use the pinned Bun and Node versions. The same workflow applies to the platform and the private repository.

## Choose the checkout

Keep only `development` and `main` long term. Check `git status --short --branch`, `git worktree list`, open pull requests and `bun run branches:check --all --refresh`. Initialize a missing private gitlink with `bun run plugin:submodules:init` and validate it with `bun run plugin:submodules:check:strict`. Preserve dirty work and unique commits.

- Read-only reviews can use the current checkout or git objects. Avoid creating a branch for a review.
- Keep each deliverable on one branch and pull request. Reuse the existing branch for repairs. For new work, start one temporary branch at current `origin/development` and target `development`. Use an extra worktree only for concurrent edits that need isolation.
- Finish private changes first. Integrate the merged gitlink once in the platform. Follow the [plugin guide](../../../docs/development/private-plugins.md).

## Test and integrate

1. Reproduce the issue and run focused tests while editing. Run `bun run check` before integration. Use `--list` to inspect the plan and `--serial` for constrained machines. Inspect failed steps in `.artifacts/ci-preflight/`. Fix failures on the same pull request.
2. Use `bun run check:integration` for the full isolated database and browser gate on the integrated candidate. It generates a fixture password and verifies teardown. For release controller work, `bun run check:release-db` rehearses the historical transitions on a separate disposable local database. Follow [testing](../../../docs/development/testing.md) and keep raw artifacts local.
3. For hosted acceptance, prefix the PR title with `[deploy-development] ` and preserve GitHub's default merge message. For squash, rebase or custom merge messages, put the marker in the final commit subject. Verify the required checks on the latest revision before merging. Wait for the actual merge before cleanup.
4. Fast-forward the integrated checkout, verify the gitlink and run `bun run branches:finish`. It refreshes both origins, prunes only merged local branches that are unpublished and unused, then reports remaining exceptions. Inspect any retained branch or worktree before acting. Never force deletion to silence a check. For one repository, use `bun run branches:prune` with optional `--private`.

## Release

With explicit Production authorization, follow [deployment](../../../docs/development/deployment.md). Open a separate `development` → `main` PR. It runs the full `Code quality` workflow once. Verify the accepted Development commit, exact release tree and database compatibility before dispatch. Check for an active deployment of that revision to avoid a duplicate. Confirm the live revision and smoke results. Report local, hosted Development and Production evidence separately, including unverified behavior.
