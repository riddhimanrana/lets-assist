import { zonedFormatter } from "@/lib/format/zoned-formatter";

const LEGACY_PROJECT_TIMEZONE = "America/Los_Angeles";

const isoDate = zonedFormatter("en-US", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const displayDate = zonedFormatter("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
});
const displayTime = zonedFormatter("en-US", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZoneName: "short",
});

export function certificateTimezone(timeZone?: string | null): string {
  if (timeZone) {
    try {
      isoDate(timeZone);
      return timeZone;
    } catch {
      // Legacy records without a valid project zone use the existing default.
    }
  }
  return LEGACY_PROJECT_TIMEZONE;
}

function instant(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function formatCertificateDate(
  value?: string | null,
  timeZone?: string | null,
  style: "iso" | "display" = "iso",
): string {
  const date = instant(value);
  if (!date) return "Unknown Date";
  const zone = certificateTimezone(timeZone);
  if (style === "display") return displayDate(zone).format(date);
  const formatter = isoDate(zone);
  const parts = formatter.formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function formatCertificateTime(
  value?: string | null,
  timeZone?: string | null,
): string {
  const date = instant(value);
  if (!date) return "Unknown";
  return displayTime(certificateTimezone(timeZone))
    .format(date)
    .replace(/[\u00a0\u202f]/gu, " ");
}
