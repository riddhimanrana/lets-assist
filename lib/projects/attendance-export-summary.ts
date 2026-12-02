import { csvCell, type AttendanceExportRecord } from "./attendance-export";

/**
 * The hours summary is a second serialization of the validated export records.
 * It exists for typing hours into a system that has no import, so it favors a
 * reader: names split for roster order, decimal hours, plain status words.
 */
export const HOURS_SUMMARY_COLUMNS = [
  "Last name",
  "First name",
  "Email",
  "Event",
  "Date",
  "Hours",
  "Minutes",
  "Status",
  "Participant",
] as const;

const GENERATIONAL_SUFFIXES = new Set([
  "jr",
  "sr",
  "ii",
  "iii",
  "iv",
  "2nd",
  "3rd",
  "4th",
]);
const isGenerationalSuffix = (token: string) =>
  GENERATIONAL_SUFFIXES.has(token.replace(/[.,]/gu, "").toLowerCase());

/**
 * Splits a display name for a roster-ordered list. The last word is the family
 * name, a generational suffix stays with the given names, and a single word is
 * a family name. "Family, Given" is read as written. Multi-word family names
 * are not detected.
 */
export function splitParticipantName(name: string | null | undefined): {
  lastName: string;
  firstName: string;
} {
  const text = (name ?? "").replace(/\s+/gu, " ").trim();
  if (!text) return { lastName: "", firstName: "" };
  const comma = text.indexOf(",");
  if (comma > 0) {
    const family = text.slice(0, comma).trim();
    const given = text
      .slice(comma + 1)
      .replaceAll(",", " ")
      .split(" ")
      .filter(Boolean);
    // "Ana Ruiz, Jr." is a suffix after a comma, not a "Family, Given" name.
    if (family && given.length > 0 && !given.every(isGenerationalSuffix))
      return { lastName: family, firstName: given.join(" ") };
  }
  const words = text
    .split(" ")
    .map((word) => word.replace(/,+$/u, ""))
    .filter(Boolean);
  const suffixes: string[] = [];
  while (words.length > 1 && isGenerationalSuffix(words.at(-1)!))
    suffixes.unshift(words.pop()!);
  const lastName = words.pop() ?? "";
  return { lastName, firstName: [...words, ...suffixes].join(" ") };
}

/** Credited minutes as decimal hours with two places, for example 165 → "2.75". */
export function decimalHours(minutes: number): string {
  return (Math.round((minutes / 60) * 100) / 100).toFixed(2);
}

const STATUS_LABELS: Record<
  AttendanceExportRecord["publicationState"],
  string
> = {
  published: "Published",
  pending: "Not published",
  unresolved: "Unresolved",
};
const PARTICIPANT_LABELS: Record<
  AttendanceExportRecord["participantType"],
  string
> = {
  account: "Account",
  guest: "Guest",
  unresolved: "Unresolved",
};

const collator = new Intl.Collator("en", { sensitivity: "base" });

export function attendanceHoursSummaryCsv(
  records: AttendanceExportRecord[],
): string {
  const rows = records.map((record) => ({
    record,
    ...splitParticipantName(record.name),
  }));
  // Array.prototype.sort is stable, so equal rows keep their export order.
  rows.sort((a, b) => {
    const dateA = a.record.serviceDate,
      dateB = b.record.serviceDate;
    if (dateA !== dateB) {
      // Rows without a service date follow the dated ones.
      if (dateA === null) return 1;
      if (dateB === null) return -1;
      return dateA < dateB ? -1 : 1;
    }
    return (
      collator.compare(a.record.projectTitle, b.record.projectTitle) ||
      collator.compare(a.lastName, b.lastName) ||
      collator.compare(a.firstName, b.firstName)
    );
  });
  let totalMinutes = 0;
  const lines = rows.map(({ record, lastName, firstName }) => {
    const minutes = record.creditedMinutes;
    if (minutes !== null) totalMinutes += minutes;
    return [
      lastName,
      firstName,
      record.email,
      record.projectTitle,
      record.serviceDate,
      minutes === null ? "" : decimalHours(minutes),
      minutes,
      STATUS_LABELS[record.publicationState],
      PARTICIPANT_LABELS[record.participantType],
    ]
      .map(csvCell)
      .join(",");
  });
  return (
    [
      HOURS_SUMMARY_COLUMNS.map(csvCell).join(","),
      ...lines,
      // One blank line separates the data from the at-a-glance totals.
      "",
      ["Total hours", decimalHours(totalMinutes)].map(csvCell).join(","),
      ["Rows", rows.length].map(csvCell).join(","),
    ].join("\r\n") + "\r\n"
  );
}
