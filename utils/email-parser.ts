import { z } from "zod";

const mailbox = z.email().max(254);

export function isValidEmail(email: string): boolean {
  return mailbox.safeParse(email).success;
}

export function parseEmails(input: string): string[] {
  // Extract emails from arbitrary pasted text, including formats like:
  // - john@example.com
  // - John Doe <john@example.com>
  // - CSV / semicolon / newline / tab-delimited rows
  const matchedEmails = input.match(/[^\s,;<>"]+@[^\s,;<>"]+/gu) ?? [];

  const emails = matchedEmails
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0 && isValidEmail(e));

  // Remove duplicates
  return [...new Set(emails)];
}
