import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { runOrganizationCutoverDb } from "./organization-cutover-db.mjs";

const cwd = fileURLToPath(new URL("../../", import.meta.url));
const releaseId = "a".repeat(64);
const config = { cwd, releaseId, databaseUrl: "test-only" };

function transport(
  snapshots,
  writeResponse = "organization-cutover-committed",
) {
  let writes = 0;
  return {
    get writes() {
      return writes;
    },
    readQuery: () => {
      assert.ok(snapshots.length);
      return snapshots.shift();
    },
    writeQuery: () => {
      writes++;
      if (writeResponse instanceof Error) throw writeResponse;
      return writeResponse;
    },
  };
}

test("each mutation reopens a read connection to confirm the exact committed state", async () => {
  for (const [operation, before, after] of [
    ["install", "clean-740", "guarded-740"],
    ["apply", "guarded-740", "guarded-741"],
    ["reopen", "guarded-741", "reopened-741"],
  ]) {
    const queries = transport([before, after, after]);
    assert.deepEqual(
      await runOrganizationCutoverDb(operation, config, queries),
      { state: after, releaseId },
    );
    assert.deepEqual(
      await runOrganizationCutoverDb(operation, config, queries),
      { state: after, releaseId },
    );
    assert.equal(queries.writes, 1);
  }
});

test("wrong phase, unmanaged 741, missing and ambiguous responses cannot authorize a write", async () => {
  for (const [operation, state] of [
    ["apply", "clean-740"],
    ["reopen", "guarded-740"],
    ["reopen", "clean-741"],
    ["install", "reopened-741"],
    ["inspect", ""],
    ["inspect", "guarded-741\nreopened-741"],
  ]) {
    const queries = transport([state]);
    await assert.rejects(runOrganizationCutoverDb(operation, config, queries));
    assert.equal(queries.writes, 0);
  }
});

test("an unacknowledged write always stops and returns fresh reconciliation evidence", async () => {
  for (const readback of ["guarded-740", "guarded-741", ""]) {
    const queries = transport(
      ["guarded-740", readback],
      new Error("private provider response"),
    );
    await assert.rejects(
      runOrganizationCutoverDb("apply", config, queries),
      (error) => {
        assert.equal(error.observedState, readback || undefined);
        assert.match(error.message, /requires reconciliation/u);
        assert.doesNotMatch(error.message, /private provider response/u);
        return true;
      },
    );
    assert.equal(queries.writes, 1);
  }
  const acknowledgedButChanged = transport(["guarded-740", "clean-741"]);
  await assert.rejects(
    runOrganizationCutoverDb("apply", config, acknowledgedButChanged),
    { observedState: "clean-741" },
  );
  const malformed = transport(["clean-740", "guarded-740"], "");
  await assert.rejects(runOrganizationCutoverDb("install", config, malformed), {
    observedState: "guarded-740",
  });
});

test("invalid release identity and unknown operations fail before connecting", async () => {
  const queries = transport([]);
  for (const bad of ["", "a".repeat(40), "B".repeat(64), null, {}]) {
    await assert.rejects(
      runOrganizationCutoverDb(
        "inspect",
        { ...config, releaseId: bad },
        queries,
      ),
      /release digest/u,
    );
  }
  await assert.rejects(
    runOrganizationCutoverDb("remove", config, queries),
    /Unknown/u,
  );
});

test("modified historical bytes and target bytes each refuse before database access", async (t) => {
  const shadow = mkdtempSync(join(tmpdir(), "organization-cutover-source-"));
  t.after(() => rmSync(shadow, { recursive: true, force: true }));
  cpSync(
    join(cwd, "supabase/migrations"),
    join(shadow, "supabase/migrations"),
    { recursive: true },
  );
  for (const name of [
    "20261020031605_project_calendar_deletion_fence.sql",
    "20261203224247_require_active_organization_integration_access.sql",
  ]) {
    const path = join(shadow, "supabase/migrations", name);
    writeFileSync(path, "-- unreviewed bytes\n", { flag: "a" });
    await assert.rejects(
      runOrganizationCutoverDb(
        "inspect",
        { ...config, cwd: shadow },
        transport([]),
      ),
      /migration bytes/u,
    );
    cpSync(join(cwd, "supabase/migrations", name), path);
  }
});
