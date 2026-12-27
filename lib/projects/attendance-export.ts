import type { Project, ProjectSchedule } from "@/types";
import { zonedFormatter } from "../format/zoned-formatter";
import {
  activeOrganizationRole,
  canManageProjectAccess,
  type OrganizationMembershipRow,
} from "./management-access";
import { certificateHours } from "./certificate-duration";
import { getPublishStateKey } from "./hours-publish-key";

export class AttendanceExportError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export type ExportScope = "project" | "organization";
export const ATTENDANCE_EXPORT_FORMATS = ["csv", "json", "summary"] as const;
export type AttendanceExportFormat = (typeof ATTENDANCE_EXPORT_FORMATS)[number];
export type AttendanceExportFilters = {
  format: AttendanceExportFormat;
  from: string | null;
  to: string | null;
  sessionId: string | null;
  projectId?: string | null;
  includeUnpublished: boolean;
};
/** The summary is a CSV, so its name carries the format instead of its extension. */
export function attendanceExportFilename(
  scope: ExportScope,
  scopeId: string,
  format: AttendanceExportFormat,
): string {
  return format === "summary"
    ? `${scope}-${scopeId}-hours-summary.csv`
    : `${scope}-${scopeId}-hours.${format}`;
}
export function parseAttendanceExportFilters(
  params: URLSearchParams,
  scope: ExportScope,
): AttendanceExportFilters {
  const allowed = new Set([
    "format",
    "from",
    "to",
    "sessionId",
    "projectId",
    "includeUnpublished",
  ]);
  for (const key of params.keys()) {
    if (!allowed.has(key) || params.getAll(key).length !== 1)
      throw new AttendanceExportError("Invalid export filter");
  }
  const format = params.get("format") ?? "csv";
  const include = params.get("includeUnpublished") ?? "false";
  if (
    !(ATTENDANCE_EXPORT_FORMATS as readonly string[]).includes(format) ||
    !["true", "false"].includes(include)
  )
    throw new AttendanceExportError(
      "Invalid export format or publication filter",
    );
  const from = params.get("from"),
    to = params.get("to"),
    sessionId = params.get("sessionId"),
    projectId = params.get("projectId");
  if (
    projectId !== null &&
    (scope !== "organization" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        projectId,
      ))
  )
    throw new AttendanceExportError("Invalid project filter");
  for (const value of [from, to]) {
    if (
      value !== null &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value)
    )
      throw new AttendanceExportError("Dates must be valid YYYY-MM-DD values");
  }
  if (from && to && from > to)
    throw new AttendanceExportError("Start date must precede end date");
  if (
    sessionId !== null &&
    (scope !== "project" || !sessionId.trim() || sessionId.length > 200)
  )
    throw new AttendanceExportError("Invalid session filter");
  return {
    format: format as AttendanceExportFormat,
    from,
    to,
    sessionId,
    projectId,
    includeUnpublished: include === "true",
  };
}
export type ExportProject = {
  id: string;
  title: string;
  organization_id: string | null;
  creator_id: string;
  can_be_managed_by_staff: boolean | null;
  project_timezone: string | null;
  event_type: Project["event_type"];
  schedule: ProjectSchedule;
  published: Record<string, boolean> | null;
};
export function canExportAttendance(
  scope: ExportScope,
  project: ExportProject | null,
  userId: string,
  membership: OrganizationMembershipRow,
): boolean {
  const role = activeOrganizationRole(membership);
  return scope === "organization"
    ? role === "admin"
    : !!project &&
        canManageProjectAccess({
          creatorId: project.creator_id,
          userId,
          organizationRole: role,
          canBeManagedByStaff: project.can_be_managed_by_staff,
        });
}
export type ExportSignup = {
  id: string;
  schedule_id: string;
  user_id: string | null;
  anonymous_id: string | null;
  check_in_time: string | null;
  check_out_time: string | null;
  status: string;
  attendance_revision: number | null;
  profile: { full_name: string | null; email: string | null } | null;
  guest: { name: string | null; email: string | null } | null;
};
export type ExportCertificate = {
  id: string;
  signup_id: string | null;
  schedule_id: string | null;
  user_id: string | null;
  volunteer_name: string | null;
  volunteer_email: string | null;
  event_start: string;
  event_end: string;
  credited_minutes: number | null;
  attendance_revision: number | null;
  type: string | null;
};
export type ExportInterval = {
  id: string;
  signup_id: string;
  check_in_time: string;
  check_out_time: string | null;
};
export type AttendanceExportRecord = {
  projectId: string;
  projectTitle: string;
  organizationId: string | null;
  sessionId: string | null;
  serviceDate: string | null;
  timezone: string;
  sourceType: "signup" | "certificate" | "roster" | "review";
  sourceId: string;
  signupId: string | null;
  participantId: string | null;
  participantType: "account" | "guest" | "unresolved";
  name: string;
  email: string;
  intervals: { checkIn: string | null; checkOut: string | null }[];
  creditedMinutes: number | null;
  publicationState: "published" | "pending" | "unresolved";
  certificateId: string | null;
  attendanceRevision: number | null;
};

const defaultTimezone = "America/Los_Angeles";
const serviceDateFormatter = zonedFormatter("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function serviceDate(
  project: ExportProject,
  sessionId: string | null,
  instant?: string | null,
): string | null {
  const schedule = project.schedule;
  const key =
    sessionId === null ? null : getPublishStateKey(project, sessionId);
  if (project.event_type === "oneTime" && key === "oneTime" && schedule.oneTime)
    return schedule.oneTime.date;
  if (project.event_type === "multiDay") {
    for (const day of schedule.multiDay ?? []) {
      if (day.slots.some((_, index) => key === `${day.date}-${index}`))
        return day.date;
    }
  }
  if (
    project.event_type === "sameDayMultiArea" &&
    schedule.sameDayMultiArea?.roles.some((role) => role.name === key)
  )
    return schedule.sameDayMultiArea.date;
  if (!instant) return null;
  const zone = project.project_timezone || defaultTimezone;
  return serviceDateFormatter(zone).format(new Date(instant));
}
export function buildAttendanceExportRecords(
  project: ExportProject,
  signups: ExportSignup[],
  certificates: ExportCertificate[],
  intervals: ExportInterval[],
  filters: AttendanceExportFilters,
): AttendanceExportRecord[] {
  const certBySignup = new Map<string, ExportCertificate>();
  for (const cert of certificates) {
    if (cert.signup_id) {
      const existing = certBySignup.get(cert.signup_id);
      if (
        !existing ||
        (cert.attendance_revision ?? -1) > (existing.attendance_revision ?? -1)
      )
        certBySignup.set(cert.signup_id, cert);
    }
  }
  const intervalBySignup = new Map<string, ExportInterval[]>();
  for (const interval of intervals)
    intervalBySignup.set(interval.signup_id, [
      ...(intervalBySignup.get(interval.signup_id) ?? []),
      interval,
    ]);
  const records: AttendanceExportRecord[] = [];
  function add(
    signup: ExportSignup | null,
    cert: ExportCertificate | undefined,
  ) {
    const sessionId = signup?.schedule_id ?? cert?.schedule_id ?? null;
    const date = serviceDate(
      project,
      sessionId,
      cert?.event_start ?? signup?.check_in_time,
    );
    if (
      (filters.sessionId &&
        (sessionId === null ||
          getPublishStateKey(project, sessionId) !==
            getPublishStateKey(project, filters.sessionId))) ||
      (filters.from && (!date || date < filters.from)) ||
      (filters.to && (!date || date > filters.to))
    )
      return;
    const sourceIntervals = signup
      ? (intervalBySignup.get(signup.id) ?? [])
      : [];
    const attendance = sourceIntervals.length
      ? sourceIntervals.map((i) => ({
          checkIn: i.check_in_time,
          checkOut: i.check_out_time,
        }))
      : signup?.check_in_time
        ? [{ checkIn: signup.check_in_time, checkOut: signup.check_out_time }]
        : cert
          ? [{ checkIn: cert.event_start, checkOut: cert.event_end }]
          : [];
    attendance.sort((a, b) => a.checkIn.localeCompare(b.checkIn));
    const currentCertificate =
      cert &&
      (cert.credited_minutes === null ||
        cert.attendance_revision === signup?.attendance_revision ||
        !signup);
    const published =
      !!cert &&
      (cert.type === "verified" || cert.type === null) &&
      currentCertificate;
    const complete =
      attendance.length > 0 &&
      attendance.every(
        (i) => i.checkOut && Date.parse(i.checkOut) > Date.parse(i.checkIn),
      );
    const publicationState = published
      ? "published"
      : complete && signup?.status === "attended"
        ? "pending"
        : "unresolved";
    if (!filters.includeUnpublished && publicationState !== "published") return;
    records.push({
      projectId: project.id,
      projectTitle: project.title,
      organizationId: project.organization_id,
      sessionId,
      serviceDate: date,
      timezone: project.project_timezone || defaultTimezone,
      sourceType: signup ? "signup" : "certificate",
      sourceId: signup?.id ?? cert!.id,
      signupId: signup?.id ?? cert?.signup_id ?? null,
      participantId:
        signup?.user_id ?? signup?.anonymous_id ?? cert?.user_id ?? null,
      participantType: signup?.user_id || cert?.user_id ? "account" : "guest",
      name:
        signup?.profile?.full_name ??
        signup?.guest?.name ??
        cert?.volunteer_name ??
        "",
      email:
        signup?.profile?.email ??
        signup?.guest?.email ??
        cert?.volunteer_email ??
        "",
      intervals: attendance,
      creditedMinutes: published
        ? Math.round(
            certificateHours(cert, () =>
              Math.max(
                0,
                (Date.parse(cert.event_end) - Date.parse(cert.event_start)) /
                  3600000,
              ),
            ) * 60,
          )
        : null,
      publicationState,
      certificateId: cert?.id ?? null,
      attendanceRevision:
        signup?.attendance_revision ?? cert?.attendance_revision ?? null,
    });
  }
  const accountSessionKey = (userId: string, scheduleId: string) =>
    `${userId}:${getPublishStateKey(project, scheduleId)}`;
  const signupCountByAccountSession = new Map<string, number>();
  for (const signup of signups) {
    if (!signup.user_id) continue;
    const key = accountSessionKey(signup.user_id, signup.schedule_id);
    signupCountByAccountSession.set(
      key,
      (signupCountByAccountSession.get(key) ?? 0) + 1,
    );
  }
  const legacyByAccountSession = new Map<string, ExportCertificate | null>();
  for (const cert of certificates) {
    if (
      !cert.signup_id &&
      cert.user_id &&
      cert.schedule_id &&
      cert.credited_minutes === null
    ) {
      const key = accountSessionKey(cert.user_id, cert.schedule_id);
      legacyByAccountSession.set(
        key,
        legacyByAccountSession.has(key) ? null : cert,
      );
    }
  }
  const usedCertificates = new Set<string>();
  for (const signup of signups) {
    const key = signup.user_id
      ? accountSessionKey(signup.user_id, signup.schedule_id)
      : null;
    const legacy =
      key && signupCountByAccountSession.get(key) === 1
        ? legacyByAccountSession.get(key)
        : undefined;
    const cert =
      certBySignup.get(signup.id) ??
      (legacy && !usedCertificates.has(legacy.id) ? legacy : undefined);
    if (cert) usedCertificates.add(cert.id);
    add(signup, cert);
  }
  const signupIds = new Set(signups.map((s) => s.id));
  for (const cert of certificates)
    if (
      !usedCertificates.has(cert.id) &&
      (!cert.signup_id || !signupIds.has(cert.signup_id))
    )
      add(null, cert);
  return records;
}
/** Quotes one CSV cell and neutralizes values a spreadsheet would run as a formula. */
export function csvCell(value: unknown): string {
  let text =
    value == null
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  if (/^\s*[=+\-@]/u.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
export function attendanceExportCsv(records: AttendanceExportRecord[]): string {
  const columns: (keyof AttendanceExportRecord)[] = [
    "projectId",
    "projectTitle",
    "organizationId",
    "sessionId",
    "serviceDate",
    "timezone",
    "sourceType",
    "sourceId",
    "signupId",
    "participantId",
    "participantType",
    "name",
    "email",
    "intervals",
    "creditedMinutes",
    "publicationState",
    "certificateId",
    "attendanceRevision",
  ];
  return (
    [
      columns.map(csvCell).join(","),
      ...records.map((record) =>
        columns.map((key) => csvCell(record[key])).join(","),
      ),
    ].join("\r\n") + "\r\n"
  );
}
