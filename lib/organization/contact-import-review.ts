import "server-only";
import { createHash } from "node:crypto";
import type {
  ContactImportParsedRow,
  ContactImportReview,
} from "@/types/contact-import";
import {
  ContactImportFileError,
  parseContactImportFile,
} from "./contact-import-parser";
import {
  directoryUnavailable,
  invitationAccessError,
  readInvitationDirectory,
  invitationSkipReason,
  type InvitationRequest,
} from "./invitation-batch";

export type ContactImportUpload = InvitationRequest & {
  file: File;
  reviewKey?: string;
};

const SAMPLE_ROWS = 10;

/** Used for the read-only preview and again at confirmation. Rechecking
 * eligibility prevents a changed list from silently gaining recipients. */
export async function prepareContactImport(request: ContactImportUpload) {
  const { organizationId, userId, role, invitationDuration, file, reviewKey } =
    request;
  const denied = await invitationAccessError(request);
  if (denied) return { success: false as const, error: denied, status: 403 };
  let parsed;
  try {
    parsed = await parseContactImportFile(file);
  } catch (error) {
    return {
      success: false as const,
      status: 400,
      error:
        error instanceof ContactImportFileError
          ? error.message
          : "Couldn’t read this file. Check the first worksheet or export a CSV and try again.",
    };
  }
  const directory = await readInvitationDirectory(request);
  if (!directory)
    return {
      success: false as const,
      status: 409,
      error: directoryUnavailable,
    };
  const eligible: ContactImportParsedRow[] = [];
  const skipped = parsed.invalidRows.map(({ rowNumber, reason }) => ({
    rowNumber,
    reason,
  }));
  let existingMembers = 0;
  let pendingInvitations = 0;
  for (const row of parsed.rows) {
    const reason = invitationSkipReason(directory, row.email);
    if (!reason) {
      eligible.push(row);
      continue;
    }
    if (directory.members.has(row.email)) existingMembers++;
    else pendingInvitations++;
    skipped.push({ rowNumber: row.rowNumber, reason });
  }
  // This fingerprint catches stale previews. Authentication and policy
  // checks on every request remain the authority for writes.
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        organizationId,
        userId,
        directory.organization.name,
        role,
        invitationDuration,
        file.name,
        parsed,
        eligible.map((row) => row.rowNumber),
      ]),
    )
    .digest("hex");
  if (reviewKey !== undefined && key !== reviewKey) {
    return {
      success: false as const,
      status: 409,
      error:
        "The file, invitation settings or recipient list changed. Review the file again.",
    };
  }
  const review: ContactImportReview = {
    reviewKey: key,
    organizationName: directory.organization.name,
    role,
    invitationDuration,
    summary: parsed.summary,
    eligible: eligible.length,
    existingMembers,
    pendingInvitations,
    sample: eligible
      .slice(0, SAMPLE_ROWS)
      .map(({ rowNumber, email, fullName }) => ({
        rowNumber,
        email,
        fullName: fullName?.slice(0, 120) || null,
      })),
    skipped: skipped
      .sort((a, b) => a.rowNumber - b.rowNumber)
      .slice(0, SAMPLE_ROWS),
    includesExtraFields: eligible.some((row) =>
      Object.keys(row.profileData).some(
        (key) => !["full_name", "first_name", "last_name"].includes(key),
      ),
    ),
  };
  return { success: true as const, review, parsed, directory, eligible };
}

export type PreparedContactImport = Extract<
  Awaited<ReturnType<typeof prepareContactImport>>,
  { success: true }
>;
