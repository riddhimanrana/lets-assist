import { certificateKind } from "./kind";
import { certificateHours } from "@/lib/projects/certificate-duration";
import { serializeCsv, certificateExportType } from "./csv";
import { formatCertificateDate, formatCertificateTime } from "./project-dates";

export type CertificateRecord = {
  id: string;
  project_title?: string | null;
  title?: string | null;
  organization_name?: string | null;
  creator_name?: string | null;
  volunteer_name?: string | null;
  volunteer_email?: string | null;
  event_start?: string | null;
  event_end?: string | null;
  event_timezone?: string | null;
  credited_minutes?: number | null;
  hours?: number | string | null;
  project_location?: string | null;
  is_certified?: boolean | null;
  isUnrecognized?: boolean;
  check_in_method?: string | null;
  issued_at?: string | null;
  type?: string | null;
  projects?: { project_timezone?: string | null } | null;
};

export interface ExportData {
  id: string;
  projectTitle: string;
  organizationName: string;
  volunteerName: string;
  volunteerEmail: string;
  date: string;
  startTime: string;
  endDate: string;
  endTime: string;
  duration: string;
  location: string;
  supervisorContact: string;
  isVerified: boolean;
  type: string;
  certificationStatus: string;
  checkInMethod: string;
  issuedDate: string;
}

export function certificateToDashboardExport(
  cert: CertificateRecord,
  userEmail: string,
): ExportData {
  const isVerified = certificateExportType(cert.type) === "platform";
  const timeZone = cert.projects?.project_timezone || cert.event_timezone;
  return {
    id: cert.id,
    projectTitle: cert.project_title || cert.title || "Unknown Project",
    organizationName:
      cert.organization_name || cert.creator_name || "Unknown Organization",
    volunteerName: cert.volunteer_name || "Unknown Volunteer",
    volunteerEmail: cert.volunteer_email || userEmail,
    date: formatCertificateDate(cert.event_start, timeZone),
    startTime: formatCertificateTime(cert.event_start, timeZone),
    endDate: formatCertificateDate(cert.event_end, timeZone),
    endTime: formatCertificateTime(cert.event_end, timeZone),
    duration: certificateHours(cert, () => Number(cert.hours || 0)).toString(),
    location: cert.project_location || "Unknown Location",
    supervisorContact: cert.creator_name || "Unknown Supervisor",
    isVerified: isVerified,
    type: isVerified ? "platform" : "self-reported", // Use lowercase to match DB values
    certificationStatus:
      certificateKind(cert) === "certified" ? "Certified" : "Participated",
    checkInMethod: cert.check_in_method || "Unknown",
    issuedDate: formatCertificateDate(cert.issued_at, timeZone),
  };
}

/** Keep one column order and encoding for both volunteer export surfaces. */
export function certificateCsv(
  certificates: readonly CertificateRecord[],
  userEmail: string,
) {
  // Build CSV with columns that match the verification modal expectations
  const headers = [
    "Certificate ID",
    "Project Title",
    "Organization Name",
    "Project Organizer Name",
    "Certification Status",
    "Certificate Type",
    "Event Start Date",
    "Event End Date",
    "Duration",
    "Location",
    "Check In Method",
    "Volunteer Name",
    "Volunteer Email",
    "Issued Date",
  ];

  const rows = certificates.map((cert) => {
    const item = certificateToDashboardExport(cert, userEmail);
    return [
      item.id, // Certificate ID
      item.projectTitle, // Project Title
      item.organizationName, // Organization Name
      item.supervisorContact, // Project Organizer Name
      item.certificationStatus, // Certification Status
      item.type, // Certificate Type
      item.date + " " + item.startTime, // Event Start Date with time
      item.endDate + " " + item.endTime, // Event End Date with time
      item.duration, // Duration
      item.location, // Location
      item.checkInMethod, // Check In Method
      item.volunteerName, // Volunteer Name
      item.volunteerEmail, // Volunteer Email
      item.issuedDate, // Issued Date
    ];
  });

  // Generate CSV. The serializer escapes quotes, so names with commas,
  // quotes, or line breaks read back exactly in the verification modal.
  return serializeCsv([headers, ...rows]);
}

export function downloadCertificates(
  certificates: readonly CertificateRecord[],
  userEmail: string,
  filename: string,
) {
  if (!certificates.length) return;
  const csvContent = certificateCsv(certificates, userEmail);

  const blob = new Blob([csvContent], { type: "text/csv" });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;

  link.download = filename;
  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  }
}
