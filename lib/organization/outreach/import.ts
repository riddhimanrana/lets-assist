import { z } from "zod";
import { parseCsv } from "@/lib/certificates/csv";

const mailbox = z.email().max(254);
const maxBytes = 512 * 1024;

export async function readOutreachCsv(value: FormDataEntryValue | null) {
  if (
    value === null ||
    (typeof value === "string" ? Buffer.byteLength(value) : value.size) >
      maxBytes
  ) {
    throw new Error("Choose a CSV file of up to 512 KB.");
  }
  const source = typeof value === "string" ? value : await value.text();
  const [headers = [], ...rows] = parseCsv(source, { strict: true });
  const names = headers.map((cell) => cell.trim().toLowerCase());
  const index = names.indexOf("email");
  if (index < 0 || names.lastIndexOf("email") !== index) {
    throw new Error("Include exactly one column named email.");
  }
  if (rows.length > 2000) throw new Error("Import up to 2,000 rows at a time.");
  const emails = new Set<string>();
  let invalidCount = 0;
  let duplicateCount = 0;
  for (const row of rows) {
    const email = row[index]?.trim().toLowerCase();
    if (
      row.length !== names.length ||
      !email ||
      !mailbox.safeParse(email).success
    )
      invalidCount++;
    else if (emails.has(email)) duplicateCount++;
    else emails.add(email);
  }
  if (!emails.size)
    throw new Error("The CSV contains no valid email addresses.");
  return {
    emails: [...emails],
    validCount: emails.size,
    invalidCount,
    duplicateCount,
    sample: [...emails].slice(0, 5),
  };
}
