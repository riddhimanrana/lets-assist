import { z } from "zod";
import type { OrganizerSignup } from "./signups-format";

const validAddress = z.email().max(254);
const maximumDraftLength = 1800;

/** Mail clients disagree on long URLs. Always offer every address for copying. */
export function volunteerContact(
  signups: readonly OrganizerSignup[],
  title: string,
) {
  const unique = new Map<string, string>();
  let eligible = 0;
  for (const signup of signups) {
    if (signup.status !== "approved" && signup.status !== "attended") continue;
    const guest = signup.anonymous_signup;
    const email = signup.user_id
      ? signup.profile?.email
      : guest?.confirmed_at && signup.anonymous_id === guest.id
        ? guest.email
        : null;
    if (!email || email.includes("\n") || email.includes("\r")) continue;
    const address = email.trim();
    if (!validAddress.safeParse(address).success) continue;
    eligible++;
    if (!unique.has(address.toLowerCase()))
      unique.set(address.toLowerCase(), address);
  }
  const recipients = [...unique.values()];
  const subject = title.replace(/\s+/gu, " ").trim();
  const href =
    "mailto:?bcc=" +
    recipients.map(encodeURIComponent).join(",") +
    "&subject=" +
    encodeURIComponent(subject);
  return {
    recipients,
    skipped: signups.length - eligible,
    duplicates: eligible - recipients.length,
    href: recipients.length && href.length <= maximumDraftLength ? href : null,
  };
}
