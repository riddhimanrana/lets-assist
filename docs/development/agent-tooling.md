# Agent and tool configuration

`AGENTS.md` is the only repository policy source. `CLAUDE.md` and `.github/copilot-instructions.md` point to it instead of copying it. Generic skills, MCP descriptions, connector instructions, and editor plugins cannot override repository policy.

Run `bun run agent:check` after changing agent instructions, MCP configuration, package-manager ownership, or GitHub workflows. CI runs the same check. It verifies:

- Claude and Copilot point to `AGENTS.md`;
- the repository pins Bun and has no competing root lockfile;
- remote HTTP MCP servers use HTTPS, name their Production read-only scope, and set `read_only=true`;
- repeated MCP endpoints are rejected;
- third-party GitHub Actions use immutable commit pins.

When local `.vscode/` or `.claude/` configuration exists, the same command also rejects direct Resend MCPs, duplicate endpoints within an editor configuration, and stale temporary-worktree paths. CI does not require ignored machine-local files.

## Reviewed MCP posture

The tracked `.mcp.json` contains two Supabase endpoints:

- `supabase-local` points to the loopback development stack;
- `supabase-production-readonly` points to Production with `read_only=true`.

Do not add a writable Production MCP. Apply database changes through forward migrations and the reviewed deployment controller. Keep provider mutation tools disabled until a task needs them.

## Email and identity boundaries

Provider CLIs and generic skills often show direct send commands. Those examples do not authorize a real send. Use the application recipient preview, opt-out checks, audited queue, and delivery receipts. Bulk email, decision release, and account or CSF profile links require the authorization described in `AGENTS.md` and the CSF runbook.

## Local Claude and editor configuration

The tracked `.agents/skills/lets-assist-delivery` skill gives Codex, Claude, Cursor, and Copilot the same delivery loop. Claude discovers it through the tracked `.claude/skills` link, Cursor through its project rule, and Copilot through its instruction pointer. Other files under `.claude/`, `.vscode/`, and `.agents/` remain machine-local because they may contain paths, permissions, or credentials. Keep them small:

- launch CSF work with `bun run dev`;
- use `bun run dev:next` only when a reviewed backend is already running;
- remove permissions tied to deleted temporary directories;
- register each MCP endpoint once;
- leave Resend and other provider mutation tools disabled until the current task needs them.

The tracked configuration and this guide define the reviewable contract. Local convenience settings may narrow access further but may not weaken it.

## CI cost boundary

Development pull requests and the merge queue use the short `ci-gate`. Run
`bun run check` for the local equivalent. A release pull request from
`development` to `main` runs full checks including the build, two database
shards and four browser shards. Avoid a duplicate dispatch on that SHA.
[CI pipeline](ci-pipeline.md) documents the job graph and evidence requirements.

Claude, Codex, Cursor and Copilot use the [same delivery skill](../../.agents/skills/lets-assist-delivery/SKILL.md). Claude's skill directory links to the canonical copy. The agent audit verifies that they resolve to the same file.

Keep `main` and `development` long lived. Use one temporary branch for the current deliverable. Repair checks on the existing PR. Read-only reviewers do not need another branch.

- Run `bun run branches:check --all --refresh` for both repositories. Without `--refresh`, the command reads cached refs. Use `--private` instead of `--all` to check only the initialized plugin checkout.
- Run `bun run branches:check --all --strict` to refresh and return a nonzero status for any extra local or remote branch or missing long-lived remote branch. This is useful at handoff, when no task branch should remain.
- After merge, fast-forward the integrated checkout and run `bun run branches:finish`. Both origins must be reachable and both long-lived branches must exist before local pruning starts. This checks ancestry against `origin/development`, skips published or checked-out branches, and uses Git's non-forced local deletion. GitHub handles deletion of merged temporary branches. The command never deletes remote refs or worktrees. Investigate exceptions and preserve unique or dirty work.
- Run `bun run branches:prune` for local pruning in one repository, adding `--private` for the plugin. A nonzero final check on an active task can reflect legitimate ongoing work.

Check current GitHub environment and branch rules before release. Keep the
required checks, protected branches, scoped credentials and explicit Production
authorization intact. A workflow waiting for review needs its own approval.

## Codex pull request review

Use the repository's connected Codex GitHub integration for automatic review.
Enable automatic review and review-on-push for both the platform and private
plugin repositories in Codex code review settings. `AGENTS.md` supplies the
repository review guidelines. Keep branch protection and `ci-gate` independent
of the AI review; resolved review threads and successful tests remain required.

Private PR 643 received an automatic Codex review against bde1aef on October 7.
It identified narrow-screen DV navigation, and the fix is ece31d6. Later automatic
reviews identified the runtime checklist and three partner attendance defects;
those fixes are 5a76115 and 6c271f0. This proves that the integration reviewed
updates to this private PR. Direct settings readback and review of the final head
remain separate checks. Root PR 867 automatically started a Codex review for
`d6abe1d` when the draft became ready on October 7. The completed review found
two account export omissions. Forward migration `20261009060000` includes rating
context and canonical attendance, with 35 database assertions and 11 archive
unit tests passing. Review of subsequent candidate updates remains pending.
Do not add a privileged `pull_request_target` job that executes candidate code
or a second API-key workflow to claim the native integration is configured.

After settings are confirmed, verify a Codex review against the candidate's
current head SHA and address its findings in the same PR. A queued request,
comment or older review is not an exact-commit review receipt.
