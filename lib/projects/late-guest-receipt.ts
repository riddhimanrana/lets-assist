import { createHash } from "node:crypto";

// Digests bind this repair to the reviewed unlisted project and recipient set
// without putting guest IDs, email addresses, or the project URL in source.
export const receiptProject =
  "1bd49095105753e1b59d12907cce302dd35a5742fe0d46509141dbdcb6d8c5a5";
export const receiptBatch =
  "ccd7916011066cf70e7d52137971e54b6d73ebf312600562a86ced51b9188cff";
export const receiptCutoff = "2026-12-09T18:35:30Z";
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const recipientDigest = (
  guest: string,
  address: string,
  signup: string,
) => digest(JSON.stringify([guest, address.trim().toLowerCase(), signup]));
export const batchDigest = (leaves: string[]) =>
  digest([...leaves].sort().join("\n"));

export function withinRecoveryWindow(now: number) {
  const start = Date.parse(receiptCutoff);
  // All possible submissions fit inside the provider's 24-hour deduplication window.
  return now >= start && now < start + 23 * 60 * 60 * 1000;
}

export function reviewedLeaves(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length === 5 &&
    value.every((x) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x)) &&
    new Set(value).size === value.length &&
    batchDigest(value) === receiptBatch
  );
}
