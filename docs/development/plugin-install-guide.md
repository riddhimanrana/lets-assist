# Plugin install and entitlement guide

How a plugin gets from the catalog into an organization, who can do each step, and what the platform actually enforces. This is the operator guide; [private plugins](private-plugins.md) is the developer guide for building one.

Read the [current limits](#current-limits) section before planning a rollout.
The control plane keeps publication, deployment, entitlement, installation,
and runtime selection as separate decisions.

## State model

| Record                             | Meaning                                                                           | What it cannot prove                                             |
| ---------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `plugin_versions`                  | Immutable, signed release publication                                             | That the release is deployed or selected by an organization      |
| `private.plugin_deployments`       | Provider deployment observation and accepted health evidence                      | That any organization uses it                                    |
| `plugins`                          | Catalog visibility, latest version, and security floor                            | That an organization is entitled or installed                    |
| `organization_plugin_entitlements` | An organization may use the plugin during the stated window                       | That it consented, installed, or selected an application runtime |
| `organization_plugin_installs`     | Enabled install, current contract, desired application version, and update policy | That a child deployment is healthy                               |
| `private.plugin_update_operations` | Idempotent, lease-bound update attempt and redacted result                        | That a failed or ambiguous provider action is safe to retry      |

No single row means "live." Application route access recomputes the catalog,
entitlement, install, release compatibility, deployment health, and caller
authorization for each request.

## The two sides

A platform administrator manages releases and access in `/admin/plugins`.
An active organization administrator manages the group’s installation in
`/organization/[id]/settings?section=plugins`. Organization staff can use
tools that their role permits. Only an active administrator can change
the installation. The server checks that role on every change.

## Admin dashboard map

Start with **Overview** and **Organization access**. A grant makes a private
plugin available to a group. The organization then reviews the permissions
and chooses whether to install it.

| Tab                     | Use it for                                                                |
| ----------------------- | ------------------------------------------------------------------------- |
| **Overview**            | Inspect releases, installations, selected runtimes and deployment health. |
| **Organization access** | Grant, expire or review a group’s access.                                 |
| **Data**                | Inspect the recorded data boundaries for a group and plugin.              |
| **Plugin details**      | Edit catalog identity, active status and release policy.                  |
| **Advanced**            | Recover a specific installation or edit its validated configuration.      |

Use **Advanced** only for reviewed operator work. Force actions still use the
leased transition. Never replace them with direct writes.

## Step 1 — Catalog control (super admin)

Open **Plugin details** in `/admin/plugins`. The server action
`upsertPluginCatalogControl` in `app/admin/plugins/server/catalog-entitlements.ts`
writes to `public.plugins`.

- **`is_active`** — the master switch. Inactive means the plugin is unavailable everywhere, regardless of entitlements or installs.
- **`visibility`** — a global plugin needs no private entitlement. All plugins still need a compatible published release in the current runtime.
- **`latest_version`** — the authoritative install target. An active catalog row may reference only a complete published `plugin_versions` release, and the loaded private manifest must match it exactly at runtime.
- **`force_update_version`** — the floor. Any organization whose `installed_version` is below this loses the plugin **entirely** at runtime until an admin updates. The value must reference a published release.

## Step 2 — Grant an entitlement (super admin)

Required for every non-`global` plugin. `upsertOrganizationPluginEntitlement` writes `public.organization_plugin_entitlements`, unique per (organization, plugin).

- **`status`**, plus **`starts_at`** / **`ends_at`** — the window. Outside it the plugin is not accessible even if installed.
- **`is_forced`** — the organization cannot disable or uninstall it, and it counts as enabled even without an install row.

`bulkUpsertOrganizationPluginEntitlements` grants to several organizations at once.

Organization administrators can use **Ask about a plugin** to open an email
draft. Sending an email does not grant an entitlement or start an installation.

## Step 3 — Install (organization admin)

Open **Settings** → **Plugins**. **No plugins available for this group** means
the catalog currently offers this group no entries. The core membership,
project and hours tools still work. **Unable to load plugins** means the read
failed. Use **Try again** before drawing conclusions about access.

1. Choose **Open plugin marketplace**. Search the descriptions, features and
   permission labels. **Clear filters** restores the full catalog.
2. Expand **Features and permissions**. Review what the plugin can do, the
   data it needs and its intended uses. Private table names and storage paths
   stay out of the description.
3. Choose **Install** when offered. Review the confirmation, grant the
   requested access and confirm. This calls `setOrganizationPluginInstallState`.
   A release waiting on deployment must become available before installation.

What happens then, in `transitionOrganizationPluginInstall`:

1. Acquire a distributed lease (`acquire_plugin_control_plane_transition_lock`, 900 s TTL, service-role only).
2. Re-check the catalog, the entitlement window, and the caller's admin role — the client's view is never trusted.
3. Run the plugin's `onInstall` lifecycle hook **before** persisting. If it throws, previously-run steps are compensated in reverse and nothing is written.
4. Write `organization_plugin_installs` with an optimistic guard on `updated_at`.
5. Write `plugin_audit_logs`.

For DVHS CSF, the installation hook seeds the chapter’s roles and point categories.

## Step 4 — Configure

When **Configure** appears, an organization admin can edit the installed
plugin’s settings. `updateOrganizationPluginConfiguration` checks the active
catalog entry and installation, applies schema defaults and validates the
result before saving. For a private plugin, **Email support about settings**
opens a draft. Keep credentials, rosters and private evidence out of the email.

> Members may be able to read the full installation configuration. Keep secrets,
> tokens and permission lists out of it. Store privileged configuration in a
> server-only table with its own authorization checks.

## Updating

1. Bump the private manifest, `release.json`, and changelog. Merge the private change and create the plugin-scoped tag on the reviewed commit.
2. Let the private workflow reconstruct, SBOM, sign, and publish the immutable release assets.
3. Let root integration verify those assets, pin the exact private commit, update the code-owned release registry, and create one forward publication migration plus pgTAP coverage.
4. Merge the root integration into `development`. This publishes the release contract. It does not update an organization.
5. For an `application` profile, deploy the signed child bytes to Development and record a separate healthy deployment observation.
6. Test the preceding install contract, then let the organization admin choose **Update** and, when offered, enable the application runtime. The embedded runtime remains the rollback choice.
7. Promote the verified root tree and schema to Production, deploy the same signed child digest, then repeat the explicit organization update and runtime choice in Production.

Migrations never advance `organization_plugin_installs`. They publish schema
and release contracts only. Organization changes go through the leased,
idempotent control-plane transition so authorization, compatibility, health,
audit, and retry behavior are rechecked at action time.

Raising `force_update_version` is the blunt instrument: every organization below that floor loses the plugin at runtime — `hasOrganizationPluginRuntimeAccess` returns false and the plugin disappears from their navigation — until an admin clicks update. Use it for a security fix, not for a routine release.

### Version integrity

Enabled installs must reference a complete published release. The server runtime additionally requires the install version to equal the code-owned release version, while CI verifies the manifest hash and confirms that the attested private commit is contained by the pinned gitlink. A mismatched catalog, install, manifest, digest, or source commit fails closed instead of silently drifting.

## Uninstalling and data deletion

`uninstallOrganizationPlugin` is mechanically control-plane-only. The `"uninstall"` branch in `lib/plugins/control-plane-transition-core.ts` never invokes `onUninstall`, `onDataDelete`, or any other plugin code; it removes only the exact `organization_plugin_installs` row (including its configuration) under the existing organization/plugin transition lease. It never references `plugin_data`. The `install.removed` audit row therefore records `platformInstallRowRemoved: true`, `pluginDataDeletionNotRequested: true`, `pluginDataRetained: true`, and only the non-content `configurationRemoved` boolean. `onUninstall` remains available solely as install compensation when an `onInstall` hook succeeded but persistence then failed; it is not part of the organization uninstall action.

`describePluginUninstallImpact` (`lib/plugins/plugin-uninstall-impact.ts`) is the single function both the confirmation dialog (`OrganizationPluginSettings.tsx`) and the success-toast message (`uninstallOrganizationPlugin`) call for this copy — it takes plain `{ pluginName, dataAccessPurposes }` data rather than a full plugin definition specifically so both the client dialog (working from the admin-settings DTO) and the server action (working from the registered definition) share one bounded, length-capped summary instead of drifting into two independently-interpolated strings. It makes no database change itself and never interpolates internal `schema.relation` identifiers, only a plugin's own declared `dataAccess[].purpose` text, deduplicated and capped. The plugin name is bounded to 80 chars and each purpose label to 100 chars. The returned type does not carry tautological literal fields (`workflowsStop`, `settingsRemoved`, `dataRetained`) or `totalDataCategoryCount`; total count is derivable as `dataCategories.length + additionalDataCategoryCount`.

A repeat uninstall call that observes no install row (a retried request, a lost first response, a double click) is an idempotent success with `changed: false` and no audit row, not a refusal and not a false `install.removed`/`execution.error`. `disable`, `config_update`, and `version_update` are unchanged: they still refuse when there is no install row, since there is nothing sensible to disable or reconfigure.

Permanent erasure is a distinct irreversible organization-admin action and dialog. It requires a fresh server-authenticated session with MFA enforcement, current active admin membership, loaded registry definition, active catalog entry, valid private entitlement, no active forced entitlement, no remaining install row, and the exact typed phrase `<organization name>/<organization UUID>/<plugin key>`. The stable UUID prevents same-named organizations from sharing a confirmation. The destructive service repeats the mutable database checks under the same organization/plugin transition lease immediately before calling `onDataDelete`.

The action is offered only when `manifest.dataDeletion` exactly and uniquely covers every `dataAccess` and `storageAccess` target, each stored relation has a tenant column, every target has a reviewed `delete` disposition, `externalSystemsNotCovered` is explicitly present, the review date is valid, execution semantics are declared, retry safety is `idempotent`, and `onDataDelete` exists. Missing, partial, retained, manually reconciled, or hook-only declarations fail closed. No private-plugin manifest declares this complete root contract yet, so the root remains compatible while permanent deletion is unavailable for those plugins. A separate private-repository change must review each target and external provider limitation before enabling it; do not infer readiness merely because DVHS CSF already has an `onDvhsCsfDataDelete` implementation.

`private.plugin_data_deletion_requests` is a service-role-only, RLS-enabled durable receipt. A request UUID is globally bound to actor, organization, plugin, confirmation fingerprint, and one current claim token. One partial unique index prevents concurrent processing for the same organization/plugin. Reported failures from an idempotent hook become `retryable_failed`; only the same request may claim a fresh attempt. A receipt left `processing` after a crash has an ambiguous outcome and is never automatically reclaimed or rerun. Successful hook completion is finalized first, then audit is attempted and attached independently, so audit failure produces a warning without turning deleted data into a false failed/replayable result. Raw hook/provider errors and confirmation text are not stored.

## What the platform enforces

Worth knowing which guarantees are real:

- **Entitlement, role, and catalog state are re-checked server-side** on every mutation. The client's view is never trusted, and direct client writes to the control-plane tables were revoked in `20260712014700`.
- **Plugin data is server-only.** The `plugin_data` schema has no `USAGE` for `anon` or `authenticated`, every table has RLS with no policies, and the only route in is a service-role client behind `hasOrganizationPluginRuntimeAccess`.
- **Every organization-scoped plugin relation carries `organization_id`**, declared per relation in the manifest as `tenantColumn`.
- **Lifecycle transitions are leased, compensated, and audited.**

## Current limits

Do not plan a rollout around behavior that is not implemented:

| Surface                                | Reality                                                                                                                                                                                                                                                                                                           |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| General percentage rollout             | The reserved `application-runtime` flag selects an exact healthy application release for one organization. There is no generic percentage-rollout engine.                                                                                                                                                         |
| Automatic-update worker                | The legacy `auto_update` field is frozen false. `update_policy` records `manual` or `security_only`, but no worker advances installs automatically. An admin must choose an update.                                                                                                                               |
| Data-isolation profiles                | Boundary rows are required and audited, and direct browser access is rejected. The `shared / dedicated_schema / dedicated_project / external` profile does not provision a new database or schema by itself. Server authorization and tenant-scoped relations remain the enforcement boundary.                    |
| `onDataDelete` / `runPluginDataDelete` | Wired only through the separate permanent-deletion action and complete manifest readiness gate. Processing receipts are not automatically rerun after ambiguous outcomes. No private manifest declares the complete contract yet, so those plugins remain deletion-unavailable pending private-repository review. |
| `plugin_runtime_contracts`             | The admin query synchronizes registered contracts and fails if a registered plugin lacks an active, aligned catalog release. It is an inventory snapshot, not an authorization source, and it is not refreshed by a background worker.                                                                            |

Plugin application releases use GitHub OIDC and Cosign. The root workflows
verify the Sigstore issuer and exact workflow identity, reconstruct the signed
digests, pin the private commit, and publish the verified signer evidence in
`plugin_versions`. See [signed plugin release integration](plugin-release-integration.md).

## Troubleshooting

| Symptom                                          | Cause to check first                                                                                                 |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Plugin missing for everyone in the org           | `plugins.is_active`; entitlement window; `force_update_version` above the org's `installed_version`                  |
| Plugin missing for members but visible to admins | The manifest's `minimumRole`, or a surface's `surfaceAccess` entry                                                   |
| **Unable to load plugins**                       | Retry the read. Check the signed-in account and active admin role, then the catalog and access query.                |
| No marketplace button                            | Check the group’s catalog entries, active entitlement window and platform notices.                                   |
| Install fails with a concurrency error           | A lease is held, or a lifecycle hook bumped `updated_at` mid-transition. Retry once, then check `plugin_audit_logs`. |
| No audit row for a config or version change      | Check the saved state and any audit warning before retrying. A repeated action may have found no change to make.     |

## Related

- [Private plugin development](private-plugins.md)
- [Plugin boundaries](../architecture/plugins.md)
- [Data and authorization boundaries](../architecture/data.md)
- [Onboarding a new CSF chapter](../csf/new-chapter-onboarding.md)
