// One service RPC changed in the disposable replay. Keep the 741 maintenance
// approval pinned to its original source, independent of this online release.
import { migrationDigests } from "./migration-digests.mjs";

export const classifierFile =
  "20261206200000_count_preapproval_hours_exclusions.sql";
export const classifierSha256 =
  "f0ae72bd35d93b535defe54ae15ef0ee39097bd1a3d1509f3f92b38c8f1043a2";
export const classifierLedger =
  "e3cad0d3ae6a741429de0ac9a6648719590d75ef8dc4506a9e646b5c89a8a97b";
export const classifierIdentity =
  "function:public.claim_due_hours_publications(p_approved_from timestamp with time zone, p_limit integer)";
export const classifierCatalogDigest = "17a41785853ea0ec63be2ef907196b36";
const organizationFile =
  "20261203224247_require_active_organization_integration_access.sql";

export function recordedMigration(file, hash) {
  return `EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations
    WHERE version = '${file.slice(0, 14)}' AND name = '${file.slice(15, -4)}'
      AND cardinality(statements) = 1
      AND encode(pg_catalog.sha256(pg_catalog.convert_to(statements[1], 'UTF8')), 'hex') = '${hash}')`;
}

// A CLI replay has its own ledger serialization. Production must have the
// exact reviewed bytes committed by each scoped migration transaction.
export const reopenedOrganizationReceipt = `(${recordedMigration(organizationFile, migrationDigests[organizationFile])}
  AND to_regprocedure('private.reject_organization_change()') IS NULL
  AND pg_catalog.obj_description(to_regprocedure('public.accept_organization_invitation(uuid,uuid)'), 'pg_proc')
      ~ '^lets-assist:organization-cutover:741:reopened:[0-9a-f]{64}$')`;
export const classifierReceipt = `(${reopenedOrganizationReceipt} AND ${recordedMigration(classifierFile, classifierSha256)})`;
