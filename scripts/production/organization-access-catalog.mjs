import {
  classifierCatalogDigest,
  classifierIdentity,
  classifierLedger,
} from "./hours-classifier-catalog.mjs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { finalSchemaCatalog, ledgerDigest } from "./final-schema-manifest.mjs";
import { csfSubmissionDeletionCatalog } from "./csf-submission-deletion-catalog.mjs";
import { accountDeletionStorageCatalog } from "./account-deletion-storage-catalog.mjs";
import { publicImageStorageCatalog } from "./public-image-storage-catalog.mjs";
import { pausedSpeechDebateCatalog } from "./paused-speech-debate-catalog.mjs";
import { publishedEmbedded732Catalog } from "./published-embedded-732-catalog.mjs";
import { projectStatusCronCatalog } from "./project-status-cron-catalog.mjs";
import { platformWorkflowRepairCatalog } from "./platform-workflow-repair-catalog.mjs";

export const organizationAccessLedger =
  "a1a0f75680923ea7f995551b940a92e060624e7dcee514ebe85a869e2f36d632";
// 744 = the 742 classifier ledger plus the organization event outreach
// migration (19 new app_private/public objects, nothing changed or removed)
// and the out-of-schedule hours hold (one replaced claim function). Captured
// from a clean isolated replay of the whole ledger; see final-schema-manifest.md.
export const outreachHoursHoldLedger =
  "b9d828781ff9b32ad19f9f1c139a0bfae4756e911af92dbf1d14c7e47235f2fa";
const outreachHoursHoldManifestSha256 =
  "abc632a011c524eeebb7640bf87f6dc82062af53286dfed25dca64c74aea11b6";

export const adminQueuesLedger =
  "e837e595fcdda16b0961c3fa7cc1796c442ce2725bf272c91cc1f735e29a685e";
const adminQueuesManifestSha256 =
  "365b5b0c4abf4c10df1c0f469222080a5282c23d627cce86ed660986a4ac1217";

export const linkedAssetsLedger =
  "adca0437afa6f2211f869f02f2280c78e62f06300f305b50f9c0f5783002e73a";
const linkedAssetsManifestSha256 =
  "72fd8be1ec3a00ab71629299c73e1b781fa2ae20b80149b25ce1c94976f9088b";

export const organizationJoiningLedger =
  "c442997b615e4152875ff08909849ba39af3f85994ccce0bce8cc8413993f301";
const organizationJoiningManifestSha256 =
  "93b0f5fa76acc90bf3990f0f2a96188ef17818ad97470578e08cdc20e5134d07";

function manifestHash(manifest) {
  return createHash("sha256")
    .update(JSON.stringify(manifest, null, 2) + "\n")
    .digest("hex");
}

function reviewedCatalog(manifest, versions) {
  let catalog = finalSchemaCatalog(manifest, versions);
  catalog = csfSubmissionDeletionCatalog(catalog);
  catalog = accountDeletionStorageCatalog(catalog);
  catalog = publicImageStorageCatalog(catalog, {
    linkedAssets:
      manifest.ledger === linkedAssetsLedger ||
      manifest.ledger === organizationJoiningLedger,
  });
  catalog = pausedSpeechDebateCatalog(catalog);
  catalog = publishedEmbedded732Catalog(catalog);
  catalog = projectStatusCronCatalog(catalog);
  catalog = platformWorkflowRepairCatalog(catalog);
  return catalog;
}

export function organizationAccessCatalog(versions) {
  const ledger = ledgerDigest(versions);
  const joining = ledger === organizationJoiningLedger;
  const assetVersions = joining ? versions.slice(0, -1) : versions;
  const assets = ledgerDigest(assetVersions) === linkedAssetsLedger;
  if (joining && !assets)
    throw new Error("Organization joining requires the reviewed 749 ledger.");
  if (assets && ledgerDigest(assetVersions.slice(0, -1)) !== adminQueuesLedger)
    throw new Error("The asset guard requires the reviewed 748 predecessor.");
  const hasAdmin = ledger === adminQueuesLedger || assets;
  if (ledger === outreachHoursHoldLedger || hasAdmin) {
    const predecessor = hasAdmin
      ? assetVersions.slice(0, assets ? -5 : -4)
      : versions;
    if (ledgerDigest(predecessor) !== outreachHoursHoldLedger)
      throw new Error(
        "The admin queue predecessor differs from the reviewed 744 ledger.",
      );
    if (ledgerDigest(predecessor.slice(0, -2)) !== classifierLedger)
      throw new Error(
        "The outreach and hours hold predecessor differs from the reviewed classifier ledger.",
      );
    const bytes = readFileSync(
      new URL("./final-schema-744.json", import.meta.url),
    );
    if (
      createHash("sha256").update(bytes).digest("hex") !==
      outreachHoursHoldManifestSha256
    )
      throw new Error(
        "Outreach and hours hold catalog bytes are not reviewed.",
      );
    const manifest = JSON.parse(bytes);
    if (hasAdmin) {
      // Billing and admin add service-only objects. Migration 747 also
      // replaces the legacy claim entry point with a compatibility wrapper.
      // Verify the full result against a separately captured clean replay.
      manifest.ledger = adminQueuesLedger;
      const changes = JSON.parse(
        readFileSync(
          new URL("./final-schema-748-changes.json", import.meta.url),
          "utf8",
        ),
      );
      const byIdentity = new Map(
        manifest.objects.map((object) => [object.identity, object]),
      );
      for (const object of changes) {
        if (
          byIdentity.has(object.identity) !==
          (object.identity === classifierIdentity)
        )
          throw new Error("Unexpected replacement in the 748 catalog.");
        byIdentity.set(object.identity, object);
      }
      manifest.objects = [...byIdentity.values()].sort((a, b) =>
        a.identity < b.identity ? -1 : a.identity > b.identity ? 1 : 0,
      );
      if (manifestHash(manifest) !== adminQueuesManifestSha256)
        throw new Error(
          "The complete 748 catalog differs from the reviewed manifest.",
        );
    }
    if (assets) {
      const guard = manifest.objects.find(
        (item) =>
          item.identity ===
          "function:app_private.guard_project_asset_object_delete()",
      );
      if (guard?.digest !== "0a6b9971226e7f80d496342b1ad6e7a3")
        throw new Error("The existing project asset guard is unrecognized.");
      guard.digest = "b3f10c14d7e821c35950ef5f02675ebc";
      manifest.ledger = linkedAssetsLedger;
      if (manifestHash(manifest) !== linkedAssetsManifestSha256)
        throw new Error(
          "The complete 749 catalog differs from the reviewed manifest.",
        );
    }
    if (joining) {
      const removal = manifest.objects.find(
        (item) =>
          item.identity ===
          "function:public.remove_organization_member_with_autojoin_suppression(p_organization_id uuid, p_membership_id uuid, p_removed_by uuid)",
      );
      if (removal?.digest !== "08a555a1595877ac2aeec418bcc7cd02")
        throw new Error(
          "The previous membership removal function is unrecognized.",
        );
      removal.digest = "4d799025127c22dcea3208dbacfe9b55";
      manifest.objects.push(
        {
          identity:
            "function:public.join_reviewed_organization_with_code(p_user_id uuid, p_join_code text, p_organization_id uuid)",
          digest: "6d8a4668e32351de11334b91bc2a2d45",
        },
        {
          identity:
            "function:public.organization_test_checkout_history(p_actor uuid, p_org uuid)",
          digest: "82c0c72539cd96f4efe9a6cebe7b3bc1",
        },
      );
      manifest.objects.sort((a, b) =>
        a.identity < b.identity ? -1 : a.identity > b.identity ? 1 : 0,
      );
      manifest.ledger = organizationJoiningLedger;
      if (manifestHash(manifest) !== organizationJoiningManifestSha256)
        throw new Error(
          "The complete 750 catalog differs from the reviewed manifest.",
        );
    }
    return reviewedCatalog(manifest, versions);
  }
  if (ledger !== organizationAccessLedger && ledger !== classifierLedger)
    return null;
  const bytes = readFileSync(
    new URL("./final-schema-741.json", import.meta.url),
  );
  if (
    createHash("sha256").update(bytes).digest("hex") !==
    "d8f4734d0624ea6381239fe9e14b0920107dca111901de4c7e48d8adb35b4d3a"
  )
    throw new Error("Organization access catalog bytes are not reviewed.");
  const manifest = JSON.parse(bytes);
  if (ledger === classifierLedger) {
    const claim = manifest.objects.find(
      (object) => object.identity === classifierIdentity,
    );
    if (ledgerDigest(versions.slice(0, -1)) !== manifest.ledger || !claim)
      throw new Error(
        "The classifier predecessor differs from the reviewed catalog.",
      );
    manifest.ledger = ledger;
    claim.digest = classifierCatalogDigest;
  }
  return reviewedCatalog(manifest, versions);
}
