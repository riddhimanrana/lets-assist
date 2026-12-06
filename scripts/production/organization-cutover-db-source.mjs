import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { acceptedCatalogQuery } from "./app-release-catalog.mjs";
import { ReleaseCheckError } from "./app-release-checks.mjs";
import { finalSchemaCatalog } from "./final-schema-manifest.mjs";
import { migrationDigests } from "./migration-digests.mjs";
import { pointsFirstRolloutStates } from "./points-first-rollout-catalog.mjs";
import { preparePointsFirstMigration } from "./points-first-rollout-plan.mjs";

const sourceSha256 =
  "c7ca2d6a6aed3ddf795da291282d852f083d560b9db8884e9629c07cc72f2b3c";
const migrationSha256 =
  "b06ca72431ebe87eeef426884c1e036c04dda8f9a1e0c7158ab5766c1c125527";

// Replayed with all nine triggers ENABLE ALWAYS. Invitation policies change in
// 741. Every other object must still match its complete canonical manifest.
function catalogChecks(count, versions) {
  const manifest = JSON.parse(
    readFileSync(new URL(`./final-schema-${count}.json`, import.meta.url)),
  );
  const canonical = acceptedCatalogQuery("", versions)
    .trim()
    .replace(/;$/u, "");
  const base = finalSchemaCatalog(manifest, versions).trim().replace(/;$/u, "");
  const guardedObjects = new Map(
    manifest.objects.map(({ identity, digest }) => [identity, digest]),
  );
  for (const [identity, digest] of Object.entries({
    "function:private.reject_organization_change()":
      "f6272f4efd508ab01fdf1faad0e712c1",
    "relation:public.organization_autojoin_suppressions":
      "537160847262d618c585198bdfeb18cc",
    "relation:public.organization_invitations":
      count === 740
        ? "a8e73957d895236d877e50eae5925bd7"
        : "79819efc37ac81e730d7d6f384548bff",
    "relation:public.organization_members": "745993f0feb8b06ee5587f068eadd28e",
    "relation:public.organizations": "88517712bb8466931e96a48a8c64763e",
  }))
    guardedObjects.set(identity, digest);

  // Keep the accepted catalog's surrounding checks for shared Storage,
  // plugins, publication and cron. Substitute only its exact inventory proof.
  if (canonical.split(base).length !== 2) {
    throw new ReleaseCheckError(
      "The accepted organization catalog contract changed.",
    );
  }
  const guarded = finalSchemaCatalog(
    {
      ...manifest,
      objects: [...guardedObjects].map(([identity, digest]) => ({
        identity,
        digest,
      })),
    },
    versions,
  )
    .trim()
    .replace(/;$/u, "");
  return { canonical, guarded: canonical.replace(base, () => guarded) };
}

export function organizationCutoverSource(cwd) {
  // preparePointsFirstMigration checks every file against migrationDigests,
  // and verifies/unframes the exact bytes returned for the atomic transaction.
  const predecessor = pointsFirstRolloutStates.at(-1).versions;
  const plan = preparePointsFirstMigration(cwd, predecessor);
  const reviewedNamesAndDigests = Object.keys(migrationDigests)
    .sort()
    .map((name) => [name, migrationDigests[name]]);
  if (
    createHash("sha256")
      .update(JSON.stringify(reviewedNamesAndDigests))
      .digest("hex") !== sourceSha256 ||
    plan.before.count !== 740 ||
    plan.after.count !== 741 ||
    plan.migration.version !== "20261203224247" ||
    plan.migration.sha256 !== migrationSha256
  ) {
    throw new ReleaseCheckError(
      "The reviewed 740 to 741 migration source differs.",
    );
  }
  return {
    plan,
    740: catalogChecks(740, plan.before.versions),
    741: catalogChecks(741, plan.after.versions),
  };
}
