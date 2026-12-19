import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { AttendanceClient } from "./AttendanceClient";
import { readAttendanceRoster } from "./roster-read";

export const metadata: Metadata = {
  title: "Attendance records",
  robots: { index: false, follow: false },
};
export default async function AttendancePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await readAttendanceRoster(id);
  if (result.state === "signed-out")
    redirect(
      `/login?redirect=${encodeURIComponent(`/projects/${id}/attendance`)}`,
    );
  if (result.state === "denied") notFound();
  if (result.state === "unavailable")
    return (
      <div className="container mx-auto max-w-6xl px-4 py-6">
        <ReadLoadError
          title="Attendance unavailable"
          description={result.message}
        />
      </div>
    );
  return <AttendanceClient key={id} roster={result.roster} />;
}
