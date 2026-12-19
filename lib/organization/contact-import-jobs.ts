import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ContactImportCreateResponse,
  ContactImportProcessResponse,
  OrganizationContactImportJob,
  OrganizationContactImportRow,
} from "@/types/contact-import";
import { hasActiveOrganizationAdminMembership } from "./active-membership";
import type {
  ContactImportUpload,
  PreparedContactImport,
} from "./contact-import-review";
import { normalizeInvitationDuration } from "./invitation-utils";
import {
  adminRequired,
  createInvitationSender,
  directoryUnavailable,
  invitationAccessError,
  readInvitationDirectory,
  sendInvitationList,
} from "./invitation-batch";

const ROW_INSERT_CHUNK_SIZE = 500;
const CLAIM_LIFETIME_MS = 10 * 60_000;
const unconfirmed =
  "Couldn’t confirm import progress. Check the invitation list before resuming.";
const busy =
  "Another batch is processing. Check the invitation list before resuming.";
export const CONTACT_IMPORT_COLUMNS =
  "id, organization_id, created_by, source_file_name, source_file_type, role, invitation_duration, status, total_rows, valid_rows, invalid_rows, duplicate_rows, processed_rows, successful_invites, failed_invites, started_at, completed_at, last_error, created_at, updated_at";

function fileSummary({ parsed }: PreparedContactImport) {
  return {
    parseSummary: parsed.summary,
    invalidRowsPreview: parsed.invalidRows.slice(0, 25),
  };
}

export async function importContactsDirectFromFile(
  request: ContactImportUpload,
  prepared: PreparedContactImport,
): Promise<ContactImportCreateResponse> {
  // Older API callers expect a result per valid row. A reviewed upload may
  // send only to the subset that the organizer confirmed.
  const rows = request.reviewKey ? prepared.eligible : prepared.parsed.rows;
  const directResult = await sendInvitationList(
    request,
    prepared.directory,
    rows,
  );
  return {
    success: true,
    mode: "direct",
    directResult,
    ...fileSummary(prepared),
  };
}

export async function createContactImportJobFromFile(
  request: ContactImportUpload,
  prepared: PreparedContactImport,
): Promise<ContactImportCreateResponse> {
  const { supabase, organizationId, userId, role, invitationDuration, file } =
    request;
  const { parsed } = prepared;
  const rows = request.reviewKey ? prepared.eligible : parsed.rows;
  if (!rows.length)
    return {
      success: false,
      error: "No new contacts to invite.",
      ...fileSummary(prepared),
    };
  const { data: job, error } = await supabase
    .from("organization_contact_import_jobs")
    .insert({
      organization_id: organizationId,
      created_by: userId,
      source_file_name: file.name,
      source_file_type: parsed.fileType,
      role,
      invitation_duration: invitationDuration,
      status: "pending",
      total_rows: parsed.summary.totalRows,
      valid_rows: rows.length,
      invalid_rows: parsed.summary.invalidRows,
      duplicate_rows: parsed.summary.duplicateRows,
      processed_rows: 0,
      successful_invites: 0,
      failed_invites: 0,
    })
    .select(CONTACT_IMPORT_COLUMNS)
    .single();
  // Only an explicitly absent table proves the insert never started.
  if (error?.code === "PGRST205" || error?.code === "42P01")
    return importContactsDirectFromFile(request, prepared);
  if (error || !job?.id || job.organization_id !== organizationId) {
    return {
      success: false,
      error:
        "Couldn’t confirm this import. Check the list before trying again.",
    };
  }
  for (let offset = 0; offset < rows.length; offset += ROW_INSERT_CHUNK_SIZE) {
    const values = rows
      .slice(offset, offset + ROW_INSERT_CHUNK_SIZE)
      .map((row) => ({
        job_id: job.id,
        organization_id: organizationId,
        row_number: row.rowNumber,
        email: row.email,
        full_name: row.fullName,
        profile_data: row.profileData,
        status: "pending",
      }));
    const { error: insertError, count } = await supabase
      .from("organization_contact_import_rows")
      .insert(values, { count: "exact" });
    if (insertError || count !== values.length) {
      const message = "Couldn’t save all contacts. This import has stopped.";
      await supabase
        .from("organization_contact_import_jobs")
        .update({
          status: "failed",
          last_error: message,
          completed_at: new Date().toISOString(),
        })
        .eq("id", job.id)
        .eq("organization_id", organizationId)
        .eq("status", "pending");
      return { success: false, error: message, ...fileSummary(prepared) };
    }
  }
  return { success: true, mode: "job", job, ...fileSummary(prepared) };
}

type JobRequest = { supabase: SupabaseClient; jobId: string; userId: string };
type Job = OrganizationContactImportJob;

async function readScopedJob({ supabase, jobId, userId }: JobRequest) {
  const { data, error } = await supabase
    .from("organization_contact_import_jobs")
    .select(CONTACT_IMPORT_COLUMNS)
    .eq("id", jobId)
    .maybeSingle();
  if (error || !data || data.id !== jobId)
    return { error: "Import job not found." } as const;
  if (
    !(await hasActiveOrganizationAdminMembership(
      supabase,
      data.organization_id,
      userId,
    ))
  )
    return { error: adminRequired } as const;
  return { job: data as Job } as const;
}

export async function getContactImportJobStatus(
  request: JobRequest,
): Promise<ContactImportProcessResponse> {
  const result = await readScopedJob(request);
  if (!result.job) return { success: false, error: result.error };
  const { job } = result;
  const { data, error } = await request.supabase
    .from("organization_contact_import_rows")
    .select("row_number,email,error,status")
    .eq("job_id", job.id)
    .eq("organization_id", job.organization_id)
    .in("status", ["failed", "skipped"])
    .order("row_number")
    .limit(25);
  if (error || !data) return { success: false, error: unconfirmed };
  return { success: true, job, failedRowsPreview: data };
}

async function countRows(
  supabase: SupabaseClient,
  job: Job,
  status?: OrganizationContactImportRow["status"],
) {
  const query = supabase
    .from("organization_contact_import_rows")
    .select("id", { count: "exact", head: true })
    .eq("job_id", job.id)
    .eq("organization_id", job.organization_id);
  const { error, count } = await (status ? query.eq("status", status) : query);
  return error || count === null || !Number.isSafeInteger(count) || count < 0
    ? null
    : count;
}

async function claimJob(
  supabase: SupabaseClient,
  job: Job,
): Promise<Job | null> {
  if (job.status === "processing") {
    const lastUpdate = Date.parse(job.updated_at);
    if (
      !Number.isFinite(lastUpdate) ||
      Date.now() - lastUpdate < CLAIM_LIFETIME_MS
    )
      return null;
  }
  // The database trigger changes updated_at on each update. A stale worker
  // cannot take a second claim or finalize another worker's progress.
  const { data, error } = await supabase
    .from("organization_contact_import_jobs")
    .update({
      status: "processing",
      started_at: job.started_at ?? new Date().toISOString(),
    })
    .eq("id", job.id)
    .eq("organization_id", job.organization_id)
    .eq("status", job.status)
    .eq("updated_at", job.updated_at)
    .select(CONTACT_IMPORT_COLUMNS)
    .maybeSingle();
  return error ||
    !data?.updated_at ||
    data.id !== job.id ||
    data.organization_id !== job.organization_id ||
    data.status !== "processing" ||
    data.updated_at === job.updated_at
    ? null
    : data;
}

async function saveProgress(
  supabase: SupabaseClient,
  job: Job,
  lastError: string | null,
): Promise<Job | null> {
  // Reconcile durable rows after an interrupted request. An unavailable
  // count is never evidence that the last batch has finished.
  const [total, pending, invited] = await Promise.all([
    countRows(supabase, job),
    countRows(supabase, job, "pending"),
    countRows(supabase, job, "invited"),
  ]);
  if (
    total !== job.valid_rows ||
    pending === null ||
    invited === null ||
    pending + invited > total
  )
    return null;
  const processed = total - pending;
  const status = pending === 0 ? "completed" : "pending";
  const { data, error } = await supabase
    .from("organization_contact_import_jobs")
    .update({
      status,
      processed_rows: processed,
      successful_invites: invited,
      failed_invites: processed - invited,
      completed_at: pending === 0 ? new Date().toISOString() : null,
      last_error: lastError,
    })
    .eq("id", job.id)
    .eq("organization_id", job.organization_id)
    .eq("status", "processing")
    .eq("updated_at", job.updated_at)
    .select(CONTACT_IMPORT_COLUMNS)
    .maybeSingle();
  return error ||
    data?.id !== job.id ||
    data.organization_id !== job.organization_id ||
    data.status !== status ||
    data.processed_rows !== processed ||
    data.successful_invites !== invited ||
    data.failed_invites !== processed - invited
    ? null
    : data;
}

export async function processContactImportJobBatch(
  request: JobRequest & { batchSize?: number },
): Promise<ContactImportProcessResponse> {
  const { supabase, userId, batchSize = 100 } = request;
  const result = await readScopedJob(request);
  if (!result.job) return { success: false, error: result.error };
  const { job } = result;
  const batch = { processed: 0, invited: 0, skipped: 0, failed: 0 };
  if (job.status !== "pending" && job.status !== "processing")
    return { success: true, job, batch };

  const invitation = {
    supabase,
    organizationId: job.organization_id,
    userId,
    role: job.role,
    invitationDuration: normalizeInvitationDuration(job.invitation_duration),
  };
  const denied = await invitationAccessError(invitation);
  if (denied) return { success: false, error: denied };
  // Never process a partially uploaded job, even if its creator disconnected.
  if (!job.valid_rows || (await countRows(supabase, job)) !== job.valid_rows)
    return {
      success: false,
      error: "The contact list is incomplete. Wait for the upload to finish.",
    };

  const claim = await claimJob(supabase, job);
  if (!claim) return { success: false, error: busy };
  const { data: rows, error } = await supabase
    .from("organization_contact_import_rows")
    .select("id,row_number,email,full_name,profile_data")
    .eq("job_id", job.id)
    .eq("organization_id", job.organization_id)
    .eq("status", "pending")
    .order("row_number")
    .limit(
      Number.isSafeInteger(batchSize)
        ? Math.max(1, Math.min(250, batchSize))
        : 100,
    );
  if (error || !rows) return { success: false, error: unconfirmed };
  const failedRowsPreview: NonNullable<
    ContactImportProcessResponse["failedRowsPreview"]
  > = [];
  let lastError: string | null = null;
  if (rows.length) {
    const directory = await readInvitationDirectory(invitation);
    if (!directory) return { success: false, error: directoryUnavailable };
    const send = await createInvitationSender(invitation, directory, job.id);
    for (const row of rows) {
      const outcome = await send({
        rowNumber: row.row_number,
        email: row.email,
        fullName: row.full_name,
        profileData: row.profile_data ?? {},
      });
      const { data: receipt, error: saveError } = await supabase
        .from("organization_contact_import_rows")
        .update({
          status: outcome.status,
          error: outcome.error ?? null,
          invitation_id: outcome.invitationId ?? null,
        })
        .eq("id", row.id)
        .eq("job_id", job.id)
        .eq("organization_id", job.organization_id)
        .eq("status", "pending")
        .select("id,status")
        .maybeSingle();
      if (
        saveError ||
        !receipt ||
        receipt.id !== row.id ||
        receipt.status !== outcome.status
      )
        return { success: false, error: unconfirmed };
      batch.processed++;
      batch[outcome.status]++;
      if (outcome.status === "failed") lastError = outcome.error ?? unconfirmed;
      if (outcome.status !== "invited" && failedRowsPreview.length < 25) {
        failedRowsPreview.push({
          row_number: row.row_number,
          email: row.email,
          status: outcome.status,
          error: outcome.error ?? null,
        });
      }
    }
  }
  const updated = await saveProgress(supabase, claim, lastError);
  if (!updated) return { success: false, error: unconfirmed };
  return { success: true, job: updated, batch, failedRowsPreview };
}
