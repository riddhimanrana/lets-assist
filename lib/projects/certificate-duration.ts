/** Preserve each historical reader's rounding when no canonical total exists. */
export function certificateHours(
  certificate: { credited_minutes?: number | null },
  legacyHours: () => number,
): number {
  return typeof certificate.credited_minutes === "number" &&
    Number.isFinite(certificate.credited_minutes) &&
    certificate.credited_minutes >= 0
    ? certificate.credited_minutes / 60
    : legacyHours();
}

export function legacyCertificateExportHours(row: {
  event_start: string;
  event_end: string;
}) {
  const elapsed = Date.parse(row.event_end) - Date.parse(row.event_start);
  // Preserve the dashboard's historical tenth-hour rounding for legacy rows.
  return Number.isFinite(elapsed) && elapsed > 0
    ? Math.round(Math.floor(elapsed / 60_000) / 6) / 10
    : 0;
}
