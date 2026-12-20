import { z } from "zod";

export const MANUAL_INVITE_LIMIT = 100;
const mailbox = z.email().max(254);

export function invitationAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return mailbox.safeParse(trimmed).success ? trimmed : null;
}

/** A malformed token must never turn into an invitation to a valid substring. */
export function reviewPastedAddresses(input: string) {
  const emails = new Set<string>();
  const invalid: string[] = [];
  let duplicates = 0;
  for (const line of input.split(/\r?\n/u)) {
    if (!line.trim()) continue;
    const candidates = line
      .split(/[\s,;<>"]+/u)
      .filter((token) => token.includes("@"));
    if (!candidates.length) invalid.push(line.trim());
    for (const candidate of candidates) {
      const email = invitationAddress(candidate);
      if (!email) invalid.push(candidate);
      else if (emails.has(email)) duplicates++;
      else emails.add(email);
    }
  }
  return { emails: [...emails], invalid, duplicates };
}
