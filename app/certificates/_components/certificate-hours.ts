import { format, parseISO, subMonths } from "date-fns";
import { certificateKind, type RecordKind } from "@/lib/certificates/kind";
import { selectHistory } from "@/lib/certificates/history-selection";
import { formatCertificateDate } from "@/lib/certificates/project-dates";
import {
  certificateHours,
  legacyCertificateExportHours,
} from "@/lib/projects/certificate-duration";

export type Certificate = {
  id: string;
  project_title: string;
  creator_name: string | null;
  is_certified: boolean;
  type: string | null;
  event_start: string;
  event_end: string;
  event_timezone: string | null;
  credited_minutes: number | null;
  volunteer_email: string | null;
  volunteer_name: string | null;
  organization_name: string | null;
  issued_at: string;
  project_location: string | null;
  check_in_method: string | null;
  projects: { project_timezone: string | null };
};
export type CertificatesListProps = {
  certificates: Certificate[];
  user: { name: string; email: string };
};
export const recordLabels: Record<RecordKind, string> = {
  certified: "Certified",
  participation: "Participation",
  personal: "Self-reported",
  unknown: "Unverified",
};

export type CertificateWithHours = Certificate & {
  kind: RecordKind;
  hours: number;
  minutes: number;
  day: string;
  dateLabel: string;
};
export type DateFilter = "all" | "6months" | "year" | "custom";
export type SortKey = "date" | "issued" | "hours" | "name";
export type Filters = {
  search: string;
  kind: RecordKind | "all";
  period: DateFilter;
  start: string;
  end: string;
};
export const initialFilters: Filters = {
  search: "",
  kind: "all",
  period: "all",
  start: "",
  end: "",
};

export function certificatePreview(cert: Certificate): CertificateWithHours {
  const zone = cert.projects.project_timezone || cert.event_timezone;
  const day = formatCertificateDate(cert.event_start, zone);
  const elapsed = Date.parse(cert.event_end) - Date.parse(cert.event_start);
  // The individual certificate uses completed minutes. Keep the historical
  // tenth-hour fallback only in CSVs for compatibility with the verifier.
  const minutes = Math.round(
    60 *
      certificateHours(cert, () =>
        Number.isFinite(elapsed)
          ? Math.max(0, Math.floor(elapsed / 60_000)) / 60
          : 0,
      ),
  );
  return {
    ...cert,
    kind: certificateKind(cert),
    minutes,
    hours: certificateHours(cert, () => legacyCertificateExportHours(cert)),
    day,
    dateLabel: formatCertificateDate(cert.event_start, zone, "display"),
  };
}

export function serviceTotals(records: readonly CertificateWithHours[]) {
  const result = {
    total: 0,
    certified: 0,
    participation: 0,
    personal: 0,
    unknown: 0,
  };
  for (const row of records) {
    result.total += row.minutes;
    result[row.kind] += row.minutes;
  }
  return result;
}

export function rangeError(filters: Filters) {
  if (filters.period !== "custom") return null;
  if (!filters.start && !filters.end)
    return "Choose a start or end date to filter your hours.";
  if (filters.start && filters.end && filters.start > filters.end)
    return "The end date must be on or after the start date.";
  return null;
}

export function matchingCertificates(
  records: CertificateWithHours[],
  filters: Filters,
  sortBy: SortKey,
  direction: "asc" | "desc",
  now = new Date(),
) {
  if (rangeError(filters)) return [];
  const boundaries = new Map<string, { from: string; to: string }>();
  const rows = selectHistory(records, { search: filters.search }).filter(
    (cert) => {
      if (filters.kind !== "all" && filters.kind !== cert.kind) return false;
      if (filters.period === "all") return true;
      if (cert.day === "Unknown Date") return false;
      if (filters.period === "custom")
        return (
          (!filters.start || cert.day >= filters.start) &&
          (!filters.end || cert.day <= filters.end)
        );
      const zone = cert.projects.project_timezone || cert.event_timezone || "";
      let bounds = boundaries.get(zone);
      if (!bounds) {
        const to = formatCertificateDate(now.toISOString(), zone);
        bounds = {
          to,
          from: format(
            subMonths(parseISO(to), filters.period === "year" ? 12 : 6),
            "yyyy-MM-dd",
          ),
        };
        boundaries.set(zone, bounds);
      }
      return cert.day >= bounds.from && cert.day <= bounds.to;
    },
  );
  return rows.sort((a, b) => {
    const compare =
      sortBy === "name"
        ? a.project_title.localeCompare(b.project_title, "en-US")
        : sortBy === "hours"
          ? a.minutes - b.minutes
          : sortBy === "issued"
            ? Date.parse(a.issued_at) - Date.parse(b.issued_at)
            : a.day.localeCompare(b.day) ||
              Date.parse(a.event_start) - Date.parse(b.event_start);
    return (
      (direction === "asc" ? compare : -compare) || a.id.localeCompare(b.id)
    );
  });
}
