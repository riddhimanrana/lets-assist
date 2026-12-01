import "server-only";

import { getAllFields, type FormSchema } from "@/lib/forms/engine";
import { getScheduleIdAliases } from "@/lib/projects/hours-publish-key";
import type { Project } from "@/types";
import type { getAdminClient } from "@/lib/supabase/admin";
import type {
  AttendanceGroupField,
  AttendancePrintSession,
  AttendanceRosterPreview,
} from "./print-types";

type AdminClient = ReturnType<typeof getAdminClient>;

const ROSTER_PAGE_SIZE = 500;
const ROSTER_MAX_ROWS = 5000;
const GROUP_LABEL_MAX_LENGTH = 40;

/**
 * Signup questions that can split a roster into separate printed lists, such
 * as "Student or adult?". Only single-choice questions qualify: every signup has
 * exactly one answer, so nobody appears on two lists.
 */
export function attendanceGroupFields(
  schema: FormSchema | null | undefined,
): AttendanceGroupField[] {
  if (!schema || !Array.isArray(schema.sections)) return [];
  return getAllFields(schema)
    .filter(
      (field) =>
        (field.type === "select" || field.type === "radio") &&
        Array.isArray(field.options) &&
        field.options.length >= 2,
    )
    .map((field) => ({
      key: field.key,
      label: field.label,
      options: (field.options ?? []).map((option) =>
        option.label.trim().slice(0, GROUP_LABEL_MAX_LENGTH),
      ),
    }));
}

/** The printed group label for one signup's answer, or "" when unanswered. */
export function attendanceGroupLabel(
  schema: FormSchema | null | undefined,
  fieldKey: string,
  responseData: unknown,
): string {
  if (!schema || !responseData || typeof responseData !== "object") return "";
  const answer = (responseData as Record<string, unknown>)[fieldKey];
  if (typeof answer !== "string" || answer.trim() === "") return "";
  const field = getAllFields(schema).find((entry) => entry.key === fieldKey);
  const option = field?.options?.find(
    (entry) => entry.value === answer || entry.label === answer,
  );
  // An answer that is no longer one of the question's options is not printed:
  // a stale free-text value must not become a heading on a public sheet.
  return option ? option.label.trim().slice(0, GROUP_LABEL_MAX_LENGTH) : "";
}

type RosterSignup = {
  id: string;
  schedule_id: string;
  response_data: unknown;
  profile: { full_name: string | null } | { full_name: string | null }[] | null;
  guest: { name: string | null } | { name: string | null }[] | null;
};

function first<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

/**
 * Names for the live preview. The prepared sheet is still snapshotted by the
 * database when the organizer prints; this read only powers the preview and
 * returns no contact details or signup ids.
 */
export async function loadAttendanceRosterPreview(
  admin: AdminClient,
  project: Project,
  sessions: AttendancePrintSession[],
  groupFields: AttendanceGroupField[],
): Promise<AttendanceRosterPreview> {
  const sessionByAlias = new Map<string, string>();
  for (const session of sessions)
    for (const alias of getScheduleIdAliases(project, session.id))
      sessionByAlias.set(alias, session.id);
  const preview: AttendanceRosterPreview = Object.fromEntries(
    sessions.map((session) => [session.id, []]),
  );
  let cursor: string | null = null;
  for (let read = 0; read < ROSTER_MAX_ROWS; read += ROSTER_PAGE_SIZE) {
    let query = admin
      .from("project_signups")
      .select(
        "id, schedule_id, response_data, profile:profiles!project_signups_user_id_fkey_profiles(full_name), guest:anonymous_signups!anonymous_id(name)",
      )
      .eq("project_id", project.id)
      .in("status", ["approved", "attended"])
      .order("id")
      .limit(ROSTER_PAGE_SIZE);
    if (cursor) query = query.gt("id", cursor);
    const { data, error } = await query;
    if (error) throw new Error(`Failed to load the roster: ${error.code}`);
    const rows = (data ?? []) as unknown as RosterSignup[];
    for (const row of rows) {
      const sessionId = sessionByAlias.get(row.schedule_id);
      if (!sessionId) continue;
      const name =
        first(row.profile)?.full_name?.trim() ||
        first(row.guest)?.name?.trim() ||
        "Volunteer";
      preview[sessionId].push({
        name,
        groups: Object.fromEntries(
          groupFields.map((field) => [
            field.key,
            attendanceGroupLabel(
              project.signup_form_schema,
              field.key,
              row.response_data,
            ),
          ]),
        ),
      });
    }
    if (rows.length < ROSTER_PAGE_SIZE) break;
    cursor = rows[rows.length - 1].id;
  }
  return preview;
}

/** Group label per signup id for a prepared sheet's rows. */
export async function loadSignupGroupLabels(
  admin: AdminClient,
  project: Project,
  fieldKey: string,
  signupIds: string[],
): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  for (let offset = 0; offset < signupIds.length; offset += 200) {
    const { data, error } = await admin
      .from("project_signups")
      .select("id, response_data")
      .eq("project_id", project.id)
      .in("id", signupIds.slice(offset, offset + 200));
    if (error) throw new Error(`Failed to load signup answers: ${error.code}`);
    for (const row of data ?? [])
      labels.set(
        row.id,
        attendanceGroupLabel(
          project.signup_form_schema,
          fieldKey,
          row.response_data,
        ),
      );
  }
  return labels;
}
