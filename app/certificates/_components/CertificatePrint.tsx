"use client";

import {
  certificateTimezone,
  formatCertificateDate,
} from "@/lib/certificates/project-dates";
import { getTimezoneAbbreviation } from "@/utils/timezone";
import { createPortal } from "react-dom";
import { usePrinting } from "@/hooks/use-printing";
import { formatHoursDuration } from "@/lib/format/hours";
import { recordLabels, type CertificateWithHours } from "./certificate-hours";

export function CertificatePrint({
  records,
  user,
  minutes,
}: {
  records: CertificateWithHours[];
  user: { name: string; email: string };
  minutes: number;
}) {
  const printing = usePrinting();
  if (!printing || !records.length) return null;
  return createPortal(
    <div id="volunteer-history-print" className="hidden print:block">
      <style>{`@media print {
        body > *:not(#volunteer-history-print) {display:none!important}
        #volunteer-history-print {display:block!important; color:#111; background:white; font: 11px/1.45 sans-serif; overflow-wrap:anywhere}
        #volunteer-history-print h1 {font-size:20px; font-weight:700; margin-bottom:4px}
        #volunteer-history-print table {width:100%; border-collapse:collapse; margin:12px 0}
        #volunteer-history-print th,#volunteer-history-print td {border:1px solid #aaa; padding:6px; text-align:left; vertical-align:top}
        #volunteer-history-print tr {break-inside:avoid}
        #volunteer-history-print th {font-weight:600}
      }`}</style>
      <h1>Volunteer service record</h1>
      <p>
        {user.name} · {user.email}
      </p>
      <p>
        {records.length} {records.length === 1 ? "entry" : "entries"} ·{" "}
        {formatHoursDuration(minutes / 60)} total
      </p>
      <table>
        <thead>
          <tr>
            {[
              "Service date",
              "Issued",
              "Project",
              "Organization or organizer",
              "Record",
              "Hours",
            ].map((label) => (
              <th scope="col" key={label}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {records.map((row) => {
            const zone = certificateTimezone(
              row.projects.project_timezone || row.event_timezone,
            );
            return (
              <tr key={row.id}>
                <td>
                  {row.dateLabel}{" "}
                  {getTimezoneAbbreviation(zone, row.event_start)}
                </td>
                <td>
                  {formatCertificateDate(row.issued_at, zone, "display")}{" "}
                  {getTimezoneAbbreviation(zone, row.issued_at)}
                </td>
                <td>{row.project_title}</td>
                <td>{row.organization_name || row.creator_name || "—"}</td>
                <td>{recordLabels[row.kind]}</td>
                <td>{formatHoursDuration(row.minutes / 60)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p>
        Dates follow each project’s local time. Self-reported hours were entered
        by the volunteer.
      </p>
    </div>,
    document.body,
  );
}
