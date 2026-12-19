import type { DateRange } from "@daypicker/react";
import { format } from "date-fns";
import type { CertificateRecord } from "./dashboard-export";
import { formatCertificateDate } from "./project-dates";

export type HistoryFilters = { search: string; range?: DateRange };
const normalize = (input: string) =>
  input
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("en-US")
    .trim();

function dates(range?: DateRange) {
  if (!range?.from) return null;
  const from = format(range.from, "yyyy-MM-dd");
  return { from, to: range.to ? format(range.to, "yyyy-MM-dd") : from };
}

/** Filter on the day of service at the project, independent of the viewer's
 * timezone and the certificate issue date. One selected day means that day. */
export function selectHistory<T extends CertificateRecord>(
  rows: T[],
  { range, search }: HistoryFilters,
): T[] {
  const query = normalize(search);
  const bounds = dates(range);
  if (!query && !bounds) return rows;
  return rows.filter((row) => {
    if (
      query &&
      !normalize(
        [
          row.project_title,
          row.title,
          row.organization_name,
          row.creator_name,
          row.project_location,
        ]
          .filter(Boolean)
          .join(" "),
      ).includes(query)
    )
      return false;
    if (!bounds) return true;
    const date = formatCertificateDate(
      row.event_start,
      row.projects?.project_timezone || row.event_timezone,
    );
    return date >= bounds.from && date <= bounds.to;
  });
}

export function historyFilename(filters: HistoryFilters, now = new Date()) {
  const bounds = dates(filters.range);
  const period = bounds
    ? bounds.from === bounds.to
      ? bounds.from
      : bounds.from + "-to-" + bounds.to
    : "all-time-" + format(now, "yyyy-MM-dd");
  // Don't put search terms or volunteer details in the downloaded filename.
  return (
    "volunteer-hours-" +
    (filters.search.trim() ? "filtered-" : "") +
    period +
    ".csv"
  );
}
