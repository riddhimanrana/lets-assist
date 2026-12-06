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
export function organizationAccessCatalog(versions) {
  const ledger = ledgerDigest(versions);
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
