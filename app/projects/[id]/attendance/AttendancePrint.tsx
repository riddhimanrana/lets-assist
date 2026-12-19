"use client";

import { usePrinting } from "@/hooks/use-printing";
import { createPortal } from "react-dom";
import {
  attendanceLabels,
  type AttendanceRoster,
  type AttendanceEntry,
} from "./attendance-format";

// The printable tree exists only while printing. It includes every match
// regardless of the visible page and renders volunteer-provided text as text.
export function AttendancePrint({
  roster,
  entries,
  clock,
}: {
  roster: AttendanceRoster;
  entries: AttendanceEntry[];
  clock: (value: string | null) => string;
}) {
  const printing = usePrinting();
  if (!printing) return null;
  return createPortal(
    <div id="live-attendance-print" className="hidden print:block">
      <style>{`@media print {
      body > *:not(#live-attendance-print) { display: none !important; }
      #live-attendance-print { display: block !important; color: #111; background: white; font: 11px/1.4 sans-serif; }
      #live-attendance-print h1 { font-weight: 700; font-size: 17px; }
      #live-attendance-print table { width: 100%; border-collapse: collapse; margin-top: 8px; }
      #live-attendance-print tr { break-inside: avoid; }
      #live-attendance-print th, #live-attendance-print td { text-align: left; vertical-align: top; padding: 5px; border: 1px solid #ddd; overflow-wrap: anywhere; }
    }`}</style>
      <h1>{roster.title} · Attendance</h1>
      <p>
        {entries.length} of {roster.rows.length} signups · {roster.timeZone} ·
        Loaded {clock(new Date(roster.loadedAt).toISOString())}
      </p>
      <table>
        <thead>
          <tr>
            {["Volunteer", "Shift", "Status", "In", "Out"].map((label) => (
              <th scope="col" key={label}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {entries.map(({ row, status, shift }) => (
            <tr key={row.id}>
              <td>
                {row.name}
                {row.guest ? " (Guest)" : ""}
                <br />
                {row.email}
              </td>
              <td>
                {shift?.label || "Unknown shift"}
                <br />
                {shift?.range}
              </td>
              <td>
                {!row.confirmed ? "Not confirmed" : attendanceLabels[status]}
              </td>
              <td>{clock(row.checkIn)}</td>
              <td>{clock(row.checkOut)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>,
    document.body,
  );
}
