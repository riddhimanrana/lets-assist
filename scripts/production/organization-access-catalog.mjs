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

function reviewedCatalog(manifest, versions) {
  let catalog = finalSchemaCatalog(manifest, versions);
  catalog = csfSubmissionDeletionCatalog(catalog);
  catalog = accountDeletionStorageCatalog(catalog);
  catalog = publicImageStorageCatalog(catalog);
  catalog = pausedSpeechDebateCatalog(catalog);
  catalog = publishedEmbedded732Catalog(catalog);
  catalog = projectStatusCronCatalog(catalog);
  catalog = platformWorkflowRepairCatalog(catalog);
  return catalog;
}

export function organizationAccessCatalog(versions) {
  const ledger = ledgerDigest(versions);
  if (ledger === outreachHoursHoldLedger) {
    if (ledgerDigest(versions.slice(0, -2)) !== classifierLedger)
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
    return reviewedCatalog(JSON.parse(bytes), versions);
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
