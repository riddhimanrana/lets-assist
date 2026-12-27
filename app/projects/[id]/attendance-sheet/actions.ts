"use server";

import { z } from "zod";
import {
  attendancePrintSessions,
  requireAttendancePrintAccess,
} from "@/lib/attendance/print-manifest";
import {
  attendanceGroupFields,
  loadSignupGroupValues,
} from "@/lib/attendance/print-roster";
import type {
  AttendancePrintRow,
  AttendancePrintSheet,
} from "@/lib/attendance/print-types";
import type { getAdminClient } from "@/lib/supabase/admin";

const METADATA_BATCH_SIZE = 40;
const sheetMetadata = z.object({
  id: z.string().uuid(),
  project_id: z.string().uuid(),
  schedule_id: z.string(),
  project_title: z.string(),
  project_timezone: z.string(),
  starts_at: z.string(),
  ends_at: z.string(),
});

async function loadPreparedMetadata(
  admin: ReturnType<typeof getAdminClient>,
  projectId: string,
  receipt: Array<{ sheet_id: string; schedule_id: string }>,
) {
  const ordered: z.infer<typeof sheetMetadata>[] = [];
  for (let i = 0; i < receipt.length; i += METADATA_BATCH_SIZE) {
    const batch = receipt.slice(i, i + METADATA_BATCH_SIZE);
    const { data, error } = await admin
      .from("project_attendance_print_sheets")
      .select(
        "id, project_id, schedule_id, project_title, project_timezone, starts_at, ends_at",
      )
      .eq("project_id", projectId)
      .in(
        "id",
        batch.map((entry) => entry.sheet_id),
      );
    const result = z.array(sheetMetadata).length(batch.length).safeParse(data);
    if (error || !result.success) return null;
    const byId = new Map(result.data.map((sheet) => [sheet.id, sheet]));
    for (const entry of batch) {
      const sheet = byId.get(entry.sheet_id);
      if (
        !sheet ||
        sheet.project_id !== projectId.toLowerCase() ||
        sheet.schedule_id !== entry.schedule_id
      )
        return null;
      ordered.push(sheet);
    }
  }
  return ordered;
}

const optionsSchema = z
  .object({
    projectId: z.string().uuid(),
    requestId: z.string().uuid().optional(),
    scheduleIds: z.array(z.string().min(1).max(200)).min(1).max(50),
    blankRows: z.number().int().min(0).max(100),
    continuationRows: z.number().int().min(0).max(30),
    groupFieldKey: z.string().min(1).max(200).optional(),
  })
  .strict();

export async function createAttendancePrintSheets(
  input: z.infer<typeof optionsSchema>,
): Promise<{ sheets: AttendancePrintSheet[] } | { error: string }> {
  const parsed = optionsSchema.safeParse(input);
  if (!parsed.success)
    return { error: "Choose sessions and valid blank row counts." };
  const access = await requireAttendancePrintAccess(parsed.data.projectId);
  if (!access)
    return { error: "You do not have permission to print this roster." };
  const groupFieldKey = parsed.data.groupFieldKey;
  if (
    groupFieldKey &&
    !attendanceGroupFields(access.project.signup_form_schema).some(
      (field) => field.key === groupFieldKey,
    )
  )
    return {
      error:
        "That grouping question is no longer on the signup form. Reload and try again.",
    };
  const sessions = attendancePrintSessions(access.project);
  const selected = [...new Set(parsed.data.scheduleIds)].map((id) =>
    sessions.find((session) => session.id === id),
  );
  if (selected.some((session) => !session))
    return {
      error: "A selected session is no longer available. Reload and try again.",
    };
  const { data: prepared, error: prepareError } = await access.admin.rpc(
    "create_attendance_print_sheets",
    {
      p_project_id: parsed.data.projectId,
      p_schedule_ids: selected.map((session) => session!.id),
      p_actor_id: access.userId,
      p_blank_rows: parsed.data.blankRows,
      p_continuation_rows: parsed.data.continuationRows,
      p_request_id: parsed.data.requestId ?? crypto.randomUUID(),
    },
  );
  const receipt = z
    .array(
      z.object({
        sheet_id: z.string().uuid().toLowerCase(),
        schedule_id: z.string(),
      }),
    )
    .max(50)
    .safeParse(prepared);
  if (
    prepareError ||
    !receipt.success ||
    receipt.data.length !== selected.length
  )
    return {
      error:
        "Could not prepare the attendance sheets. Retry to recover this request.",
    };
  const seen = new Set<string>();
  for (const [index, entry] of receipt.data.entries()) {
    if (entry.schedule_id !== selected[index]?.id || seen.has(entry.sheet_id))
      return {
        error: "Could not verify the prepared sessions. Reload and try again.",
      };
    seen.add(entry.sheet_id);
  }
  const metadata = await loadPreparedMetadata(
    access.admin,
    parsed.data.projectId,
    receipt.data,
  );
  if (!metadata)
    return { error: "Could not load the prepared sheet. Please try again." };
  const sheets: AttendancePrintSheet[] = [];
  for (const [index, sheet] of metadata.entries()) {
    const session = selected[index]!;
    const sheetId = sheet.id;
    const rows: Array<{
      row_reference: string;
      row_number: number;
      row_kind: AttendancePrintRow["rowKind"];
      printed_name: string;
      signup_id: string | null;
    }> = [];
    for (let offset = 0; offset < 5130; offset += 500) {
      const { data: page, error: rowsError } = await access.admin
        .from("project_attendance_print_rows")
        .select("row_reference, row_number, row_kind, printed_name, signup_id")
        .eq("sheet_id", sheetId)
        .eq("project_id", parsed.data.projectId)
        .order("row_number")
        .range(offset, offset + 499);
      if (rowsError || !page)
        return {
          error: "Could not load the prepared sheet. Please try again.",
        };
      rows.push(...page);
      if (page.length < 500) break;
    }
    let groups = new Map<string, string>();
    if (groupFieldKey) {
      try {
        groups = await loadSignupGroupValues(
          access.admin,
          access.project,
          groupFieldKey,
          rows.flatMap((row) => (row.signup_id ? [row.signup_id] : [])),
        );
      } catch {
        return {
          error: "Could not load the signup answers. Please try again.",
        };
      }
    }
    sheets.push({
      sheetReference: sheet.id,
      projectTitle: sheet.project_title,
      sessionLabel: session.label,
      timezone: sheet.project_timezone,
      startsAt: sheet.starts_at,
      endsAt: sheet.ends_at,
      rows: rows.map((row) => ({
        rowReference: row.row_reference,
        rowNumber: row.row_number,
        rowKind: row.row_kind as AttendancePrintRow["rowKind"],
        name: row.printed_name,
        ...(groupFieldKey && row.signup_id
          ? { group: groups.get(row.signup_id) ?? "" }
          : {}),
      })),
    });
  }
  const currentAccess = await requireAttendancePrintAccess(
    parsed.data.projectId,
  );
  if (!currentAccess || currentAccess.userId !== access.userId)
    return { error: "You no longer have permission to print this roster." };
  return { sheets };
}
