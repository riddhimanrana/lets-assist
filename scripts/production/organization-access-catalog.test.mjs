import { historicalReleaseTestFixture } from "./historical-release-test-fixture.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { expectedVersions } from "./app-release-checks.mjs";
import { acceptedCatalogQuery } from "./app-release-catalog.mjs";
import {
  maintenanceTarget,
  selectMaintenanceLedger,
} from "./maintenance-preflight.mjs";
import { pointsFirstRolloutStates } from "./points-first-rollout-catalog.mjs";
import { migrationDigests } from "./migration-digests.mjs";
const historical = historicalReleaseTestFixture("20261203224247");
process.once("exit", historical.dispose);
const root = historical.cwd;
const versions = expectedVersions(root);
const manifest = (count) =>
  JSON.parse(
    readFileSync(new URL(`./final-schema-${count}.json`, import.meta.url)),
  );

test("organization release pins only the five replayed schema changes", () => {
  const before = new Map(
    manifest(740).objects.map((row) => [row.identity, row.digest]),
  );
  const current = manifest(741);
  assert.equal(current.objects.length, before.size + 1);
  assert.deepEqual(
    current.objects
      .filter((row) => before.get(row.identity) !== row.digest)
      .map((row) => row.identity),
    [
      "function:public.accept_organization_invitation(p_user_id uuid, p_token uuid)",
      "function:public.accept_organization_invitations_on_join()",
      "function:public.join_organization_with_code(p_user_id uuid, p_join_code text)",
      "relation:public.organization_calendar_events",
      "relation:public.organization_invitations",
    ],
  );
  assert.deepEqual(maintenanceTarget(root), versions);
  const name =
    "20261203224247_require_active_organization_integration_access.sql";
  assert.equal(
    migrationDigests[name],
    createHash("sha256")
      .update(
        readFileSync(
          new URL(`../../supabase/migrations/${name}`, import.meta.url),
        ),
      )
      .digest("hex"),
  );
});

test("completed canonical history upgrades but partial historical rollouts stay bound", () => {
  assert.deepEqual(
    selectMaintenanceLedger(versions, versions.slice(0, 740), "before"),
    versions.slice(0, 740),
  );
  assert.deepEqual(
    selectMaintenanceLedger(versions, versions, "target"),
    versions,
  );
  assert.throws(() =>
    selectMaintenanceLedger(versions, versions.slice(0, 740), "target"),
  );
  assert.throws(() =>
    acceptedCatalogQuery("", [...versions, "20990101000000"]),
  );
  assert.throws(() => acceptedCatalogQuery("", [...versions].reverse()));
});

test("partial noncanonical histories cannot jump to the organization target", () => {
  for (const state of pointsFirstRolloutStates.filter(
    (state) => state.count < 740,
  ))
    assert.throws(() =>
      selectMaintenanceLedger(versions, state.versions, "before"),
    );
});

test("new catalog retains shared storage, plugin and cron checks", () => {
  const sql = acceptedCatalogQuery("", versions);
  for (const name of [
    "accept_organization_invitation",
    "project_asset_object_delete_guard",
    "process-project-statuses",
    "csf_review_name_order",
  ])
    assert.ok(sql.includes(name), name);
});
