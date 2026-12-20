import { createClient } from "@/lib/supabase/server";
import { sendOrganizationInvitations } from "./invitation-delivery-batch";
import { hasActiveOrganizationAdminMembership as isOrgAdmin } from "./active-membership";
import {
  contactImportError,
  parseContactImportFile,
} from "@/lib/organization/contact-import-parser";
import {
  normalizeInvitationDuration,
  type InvitationDuration,
} from "@/lib/organization/invitation-utils";
import type {
  ContactImportCreateResponse,
  ContactImportProcessResponse,
  ContactImportRole,
  OrganizationContactImportJob,
} from "@/types/contact-import";
import type { BulkInviteResponse } from "@/types/invitation";

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

type ContactImportJobRow = {
  id: string;
  organization_id: string;
  created_by: string | null;
  source_file_name: string;
  source_file_type: "csv" | "xlsx" | "xls";
  role: ContactImportRole;
  invitation_duration: InvitationDuration;
  status: "pending" | "processing" | "completed" | "failed" | "cancelled";
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  duplicate_rows: number;
  processed_rows: number;
  successful_invites: number;
  failed_invites: number;
  started_at: string | null;
  completed_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

type ContactImportRowRow = {
  id: string;
  row_number: number;
  email: string;
  full_name: string | null;
  profile_data: Record<string, string> | null;
  status: "pending" | "invited" | "skipped" | "failed";
  error: string | null;
  invitation_id: string | null;
};

type OrganizationContext = {
  id: string;
  name: string;
  username: string;
};

const DEFAULT_BATCH_SIZE = 100;
const MAX_BATCH_SIZE = 250;
const ROW_INSERT_CHUNK_SIZE = 500;

function toJob(row: ContactImportJobRow): OrganizationContactImportJob {
  return {
    id: row.id,
    organization_id: row.organization_id,
    created_by: row.created_by,
    source_file_name: row.source_file_name,
    source_file_type: row.source_file_type,
    role: row.role,
    invitation_duration: row.invitation_duration,
    status: row.status,
    total_rows: row.total_rows,
    valid_rows: row.valid_rows,
    invalid_rows: row.invalid_rows,
    duplicate_rows: row.duplicate_rows,
    processed_rows: row.processed_rows,
    successful_invites: row.successful_invites,
    failed_invites: row.failed_invites,
    started_at: row.started_at,
    completed_at: row.completed_at,
    last_error: row.last_error,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function getOrganizationContext(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<OrganizationContext | null> {
  const { data, error } = await supabase
    .from("organizations")
    .select("id, name, username")
    .eq("id", organizationId)
    .single();

  if (error || !data) {
    return null;
  }

  return data as OrganizationContext;
}

async function getInviterName(
  supabase: SupabaseClient,
  inviterId: string | null,
): Promise<string> {
  if (!inviterId) {
    return "An admin";
  }

  const { data } = await supabase
    .from("profiles")
    .select("full_name, email")
    .eq("id", inviterId)
    .single();

  const profile = data as {
    full_name: string | null;
    email: string | null;
  } | null;
  return profile?.full_name || profile?.email || "An admin";
}

export async function createContactImportJobFromFile(params: {
  supabase: SupabaseClient;
  organizationId: string;
  userId: string;
  role: ContactImportRole;
  invitationDuration?: InvitationDuration;
  file: File;
}): Promise<ContactImportCreateResponse> {
  const { supabase, organizationId, userId, role, file } = params;
  const invitationDuration = normalizeInvitationDuration(
    params.invitationDuration,
  );

  const admin = await isOrgAdmin(supabase, organizationId, userId);
  if (!admin) {
    return {
      success: false,
      error: "Only organization admins can run contact imports.",
    };
  }

  const organization = await getOrganizationContext(supabase, organizationId);
  if (!organization) {
    return { success: false, error: "Organization not found." };
  }

  let parsed;
  try {
    parsed = await parseContactImportFile(file);
  } catch (error) {
    return {
      success: false,
      error: contactImportError(error),
    };
  }

  const noValidRows = parsed.rows.length === 0;
  const initialStatus: ContactImportJobRow["status"] = noValidRows
    ? "failed"
    : "pending";
  const initialError = noValidRows
    ? "No valid email rows were found in the uploaded file."
    : null;

  const { data: jobData, error: createJobError } = await supabase
    .from("organization_contact_import_jobs")
    .insert({
      organization_id: organization.id,
      created_by: userId,
      source_file_name: file.name,
      source_file_type: parsed.fileType,
      role,
      invitation_duration: invitationDuration,
      status: initialStatus,
      total_rows: parsed.summary.totalRows,
      valid_rows: parsed.summary.validRows,
      invalid_rows: parsed.summary.invalidRows,
      duplicate_rows: parsed.summary.duplicateRows,
      processed_rows: noValidRows ? 0 : 0,
      successful_invites: 0,
      failed_invites: noValidRows ? parsed.summary.invalidRows : 0,
      completed_at: noValidRows ? new Date().toISOString() : null,
      last_error: initialError,
    })
    .select(
      "id, organization_id, created_by, source_file_name, source_file_type, role, invitation_duration, status, total_rows, valid_rows, invalid_rows, duplicate_rows, processed_rows, successful_invites, failed_invites, started_at, completed_at, last_error, created_at, updated_at",
    )
    .single();

  if (createJobError || !jobData) {
    return {
      success: false,
      error: createJobError?.message || "Failed to create contact import job.",
    };
  }

  const job = jobData as ContactImportJobRow;

  if (!noValidRows) {
    const rowPayload = parsed.rows.map((row) => ({
      job_id: job.id,
      organization_id: organization.id,
      row_number: row.rowNumber,
      email: row.email,
      full_name: row.fullName,
      profile_data: row.profileData,
      status: "pending" as const,
    }));

    for (let i = 0; i < rowPayload.length; i += ROW_INSERT_CHUNK_SIZE) {
      const chunk = rowPayload.slice(i, i + ROW_INSERT_CHUNK_SIZE);
      const { error: rowInsertError } = await supabase
        .from("organization_contact_import_rows")
        .insert(chunk);

      if (rowInsertError) {
        await supabase
          .from("organization_contact_import_jobs")
          .update({
            status: "failed",
            last_error: rowInsertError.message,
            completed_at: new Date().toISOString(),
          })
          .eq("id", job.id);

        return {
          success: false,
          error: "Failed to store parsed contact rows for processing.",
          parseSummary: parsed.summary,
          invalidRowsPreview: parsed.invalidRows.slice(0, 25),
        };
      }
    }
  }

  return {
    success: true,
    job: toJob(job),
    parseSummary: parsed.summary,
    invalidRowsPreview: parsed.invalidRows.slice(0, 25),
    message: noValidRows
      ? "Import saved, but no valid contacts were found to invite."
      : "Import uploaded and queued for batch processing.",
  };
}

export async function getContactImportJobStatus(params: {
  supabase: SupabaseClient;
  jobId: string;
  userId: string;
}): Promise<ContactImportProcessResponse> {
  const { supabase, jobId, userId } = params;

  const { data: jobData, error: jobError } = await supabase
    .from("organization_contact_import_jobs")
    .select(
      "id, organization_id, created_by, source_file_name, source_file_type, role, invitation_duration, status, total_rows, valid_rows, invalid_rows, duplicate_rows, processed_rows, successful_invites, failed_invites, started_at, completed_at, last_error, created_at, updated_at",
    )
    .eq("id", jobId)
    .single();

  if (jobError || !jobData) {
    return { success: false, error: "Import job not found." };
  }

  const job = jobData as ContactImportJobRow;
  const admin = await isOrgAdmin(supabase, job.organization_id, userId);

  if (!admin) {
    return {
      success: false,
      error: "Only organization admins can access this import job.",
    };
  }

  const { data: failedRows } = await supabase
    .from("organization_contact_import_rows")
    .select("row_number, email, error, status")
    .eq("job_id", job.id)
    .in("status", ["failed", "skipped"])
    .order("row_number", { ascending: true })
    .limit(25);

  return {
    success: true,
    job: toJob(job),
    failedRowsPreview: (failedRows || []) as Array<{
      row_number: number;
      email: string;
      error: string | null;
      status: "failed" | "skipped";
    }>,
  };
}

export async function processContactImportJobBatch(params: {
  supabase: SupabaseClient;
  jobId: string;
  userId: string;
  batchSize?: number;
}): Promise<ContactImportProcessResponse> {
  const { supabase, jobId, userId } = params;
  const batchSize = Math.min(
    Math.max(params.batchSize ?? DEFAULT_BATCH_SIZE, 1),
    MAX_BATCH_SIZE,
  );

  const { data: jobData, error: jobError } = await supabase
    .from("organization_contact_import_jobs")
    .select(
      "id, organization_id, created_by, source_file_name, source_file_type, role, invitation_duration, status, total_rows, valid_rows, invalid_rows, duplicate_rows, processed_rows, successful_invites, failed_invites, started_at, completed_at, last_error, created_at, updated_at",
    )
    .eq("id", jobId)
    .single();

  if (jobError || !jobData) {
    return { success: false, error: "Import job not found." };
  }

  const job = jobData as ContactImportJobRow;
  const admin = await isOrgAdmin(supabase, job.organization_id, userId);
  if (!admin) {
    return {
      success: false,
      error: "Only organization admins can process this import job.",
    };
  }

  if (
    job.status === "completed" ||
    job.status === "failed" ||
    job.status === "cancelled"
  ) {
    return {
      success: true,
      job: toJob(job),
      batch: {
        processed: 0,
        invited: 0,
        skipped: 0,
        failed: 0,
      },
    };
  }

  const organization = await getOrganizationContext(
    supabase,
    job.organization_id,
  );
  if (!organization) {
    return {
      success: false,
      error: "Organization not found for this import job.",
    };
  }

  const invitationDuration = normalizeInvitationDuration(
    job.invitation_duration,
  );
  const inviterName = await getInviterName(supabase, job.created_by);
  if (!job.started_at) {
    await supabase
      .from("organization_contact_import_jobs")
      .update({ status: "processing", started_at: new Date().toISOString() })
      .eq("id", job.id);
  } else {
    await supabase
      .from("organization_contact_import_jobs")
      .update({ status: "processing" })
      .eq("id", job.id);
  }

  const { data: pendingRowsData, error: pendingRowsError } = await supabase
    .from("organization_contact_import_rows")
    .select(
      "id, row_number, email, full_name, profile_data, status, error, invitation_id",
    )
    .eq("job_id", job.id)
    .eq("status", "pending")
    .order("row_number", { ascending: true })
    .limit(batchSize);

  if (pendingRowsError) {
    await supabase
      .from("organization_contact_import_jobs")
      .update({
        status: "failed",
        last_error: pendingRowsError.message,
        completed_at: new Date().toISOString(),
      })
      .eq("id", job.id);

    return {
      success: false,
      error: "Failed to fetch pending import rows.",
    };
  }

  const pendingRows = (pendingRowsData || []) as ContactImportRowRow[];

  if (pendingRows.length === 0) {
    const { data: completedJobData } = await supabase
      .from("organization_contact_import_jobs")
      .update({
        status: "completed",
        completed_at: new Date().toISOString(),
      })
      .eq("id", job.id)
      .select(
        "id, organization_id, created_by, source_file_name, source_file_type, role, invitation_duration, status, total_rows, valid_rows, invalid_rows, duplicate_rows, processed_rows, successful_invites, failed_invites, started_at, completed_at, last_error, created_at, updated_at",
      )
      .single();

    return {
      success: true,
      job: completedJobData
        ? toJob(completedJobData as ContactImportJobRow)
        : toJob(job),
      batch: {
        processed: 0,
        invited: 0,
        skipped: 0,
        failed: 0,
      },
    };
  }

  let invitedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let lastErrorMessage: string | null = null;
  const failedRowsPreview: NonNullable<
    ContactImportProcessResponse["failedRowsPreview"]
  > = [];
  let saveFailed = false;
  await sendOrganizationInvitations({
    supabase,
    organization,
    invitationDuration,
    inviterName,
    invitedBy: job.created_by,
    role: job.role,
    importJobId: job.id,
    contacts: pendingRows.map((row) => ({
      email: row.email,
      fullName: row.full_name,
      profileData: row.profile_data,
    })),
    async recordResult(index, result) {
      const row = pendingRows[index];
      const status = result.success
        ? "invited"
        : result.skipped
          ? "skipped"
          : "failed";
      const reason = result.error ?? null;
      const { data: saved, error } = await supabase
        .from("organization_contact_import_rows")
        .update({
          status,
          error: reason,
          invitation_id: result.invitationId ?? null,
        })
        .eq("organization_id", job.organization_id)
        .eq("job_id", job.id)
        .eq("id", row.id)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();
      if (error || !saved) saveFailed = true;
      if (status === "invited") {
        invitedCount++;
        return;
      }
      if (status === "skipped") skippedCount++;
      else {
        failedCount++;
        lastErrorMessage = reason;
      }
      failedRowsPreview.push({
        row_number: row.row_number,
        email: row.email,
        error: reason,
        status,
      });
    },
  });
  if (saveFailed)
    return {
      success: false,
      error:
        "Could not confirm the import results. Check invitation history before retrying.",
    };

  const { count: remainingPendingRows, error: remainingError } = await supabase
    .from("organization_contact_import_rows")
    .select("id", { count: "exact", head: true })
    .eq("job_id", job.id)
    .eq("status", "pending");

  if (remainingError || remainingPendingRows === null)
    return {
      success: false,
      error:
        "Could not check the remaining rows. Check invitation history before retrying.",
    };
  const nextStatus: ContactImportJobRow["status"] =
    remainingPendingRows === 0 ? "completed" : "pending";

  const { data: updatedJobData, error: updateJobError } = await supabase
    .from("organization_contact_import_jobs")
    .update({
      status: nextStatus,
      processed_rows: Math.min(
        job.processed_rows + pendingRows.length,
        job.valid_rows,
      ),
      successful_invites: job.successful_invites + invitedCount,
      failed_invites: job.failed_invites + failedCount + skippedCount,
      completed_at:
        nextStatus === "completed" ? new Date().toISOString() : null,
      last_error: lastErrorMessage,
    })
    .eq("id", job.id)
    .select(
      "id, organization_id, created_by, source_file_name, source_file_type, role, invitation_duration, status, total_rows, valid_rows, invalid_rows, duplicate_rows, processed_rows, successful_invites, failed_invites, started_at, completed_at, last_error, created_at, updated_at",
    )
    .single();

  if (updateJobError || !updatedJobData) {
    return {
      success: false,
      error:
        "Could not save import progress. Check invitation history before retrying.",
    };
  }

  return {
    success: true,
    job: toJob(updatedJobData as ContactImportJobRow),
    batch: {
      processed: pendingRows.length,
      invited: invitedCount,
      skipped: skippedCount,
      failed: failedCount,
    },
    failedRowsPreview: failedRowsPreview.slice(0, 25),
  };
}

export async function importContactsDirectFromFile(params: {
  supabase: SupabaseClient;
  organizationId: string;
  userId: string;
  role: ContactImportRole;
  invitationDuration?: InvitationDuration;
  file: File;
}): Promise<
  ContactImportCreateResponse & {
    mode: "direct";
    directResult: BulkInviteResponse;
  }
> {
  const { supabase, organizationId, userId, role, file } = params;
  const invitationDuration = normalizeInvitationDuration(
    params.invitationDuration,
  );

  const admin = await isOrgAdmin(supabase, organizationId, userId);
  if (!admin) {
    const deniedResult: BulkInviteResponse = {
      total: 0,
      successful: 0,
      failed: 0,
      results: [],
    };

    return {
      success: false,
      error: "Only organization admins can run contact imports.",
      mode: "direct",
      directResult: deniedResult,
    };
  }

  const organization = await getOrganizationContext(supabase, organizationId);
  if (!organization) {
    const missingOrgResult: BulkInviteResponse = {
      total: 0,
      successful: 0,
      failed: 0,
      results: [],
    };

    return {
      success: false,
      error: "Organization not found.",
      mode: "direct",
      directResult: missingOrgResult,
    };
  }

  let parsed;
  try {
    parsed = await parseContactImportFile(file);
  } catch (error) {
    return {
      success: false,
      mode: "direct",
      directResult: {
        total: 0,
        successful: 0,
        failed: 0,
        results: [],
      },
      error: contactImportError(error),
    };
  }

  if (parsed.rows.length === 0) {
    const emptyResult: BulkInviteResponse = {
      total: 0,
      successful: 0,
      failed: 0,
      results: [],
    };

    return {
      success: true,
      mode: "direct",
      directResult: emptyResult,
      parseSummary: parsed.summary,
      invalidRowsPreview: parsed.invalidRows.slice(0, 25),
      message: "No valid contacts were found in the uploaded file.",
    };
  }

  const inviterName = await getInviterName(supabase, userId);
  const directResult = await sendOrganizationInvitations({
    supabase,
    organization,
    invitationDuration,
    inviterName,
    invitedBy: userId,
    role,
    contacts: parsed.rows,
  });

  return {
    success: true,
    mode: "direct",
    directResult,
    parseSummary: parsed.summary,
    invalidRowsPreview: parsed.invalidRows.slice(0, 25),
    message: "Import processed directly without background jobs.",
  };
}
