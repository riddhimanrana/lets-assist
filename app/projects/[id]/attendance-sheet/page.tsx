import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  attendancePrintSessions,
  requireAttendancePrintAccess,
} from "@/lib/attendance/print-manifest";
import {
  attendanceGroupFields,
  loadAttendanceRosterPreview,
} from "@/lib/attendance/print-roster";
import { AttendanceSheetClient } from "./AttendanceSheetClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const metadata: Metadata = {
  title: "Attendance sheets",
  robots: { index: false, follow: false },
};

export default async function AttendanceSheetPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const access = await requireAttendancePrintAccess(id);
  if (!access) notFound();
  const sessions = attendancePrintSessions(access.project);
  const groupFields = attendanceGroupFields(access.project.signup_form_schema);
  const roster = await loadAttendanceRosterPreview(
    access.admin,
    access.project,
    sessions,
    groupFields,
  );
  return (
    <AttendanceSheetClient
      projectId={id}
      projectTitle={access.project.title}
      timezone={access.project.project_timezone || "America/Los_Angeles"}
      sessions={sessions}
      roster={roster}
      groupFields={groupFields}
    />
  );
}
