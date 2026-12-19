export const organizationEmail = "contact@lets-assist.com";
export const inquirySubject = "Help setting up Let’s Assist";
export const volunteerRanges = [
  "Under 25",
  "25–99",
  "100–499",
  "500 or more",
  "Still planning",
];

export type InquiryMessage = {
  body: string;
  mailto: string | null;
};
type FieldName =
  "name" | "email" | "organization" | "volunteers" | "goals" | "source";
export const fieldLimits = {
  name: 80,
  email: 254,
  organization: 120,
  goals: 1200,
  source: 100,
};

// Keep recipients and headers fixed. The organizer's details belong only in
// the message, including any punctuation, international text or line breaks.
export function prepareInquiry(
  data: FormData,
): { message: InquiryMessage } | { field: FieldName; problem: string } {
  const read = (key: FieldName) => {
    const value = data.get(key);
    return typeof value === "string" ? value.trim() : "";
  };
  const name = read("name");
  const email = read("email");
  const organization = read("organization");
  const volunteers = read("volunteers");
  const goals = read("goals");
  const source = read("source");
  if (!name || name.length > fieldLimits.name)
    return { field: "name", problem: "Enter your name." };
  if (!/^[^\s@]+@[^\s@]+$/u.test(email) || email.length > fieldLimits.email)
    return { field: "email", problem: "Enter an email we can reply to." };
  if (!organization || organization.length > fieldLimits.organization)
    return { field: "organization", problem: "Enter your group’s name." };
  if (!volunteerRanges.includes(volunteers))
    return {
      field: "volunteers",
      problem: "Choose an estimate or select Still planning.",
    };
  if (!goals || goals.length > fieldLimits.goals)
    return { field: "goals", problem: "Describe what you’d like help with." };
  if (source.length > fieldLimits.source)
    return { field: "source", problem: "Shorten how you found us." };
  const body = [
    "Hello Let’s Assist team,",
    "",
    `I’m ${name} from ${organization}. We’re looking for help setting up Let’s Assist.`,
    "",
    goals,
    "",
    `Estimated volunteers per month — ${volunteers}`,
    ...(source ? [`How we found you — ${source}`] : []),
    `Please reply to ${email}.`,
  ]
    .join("\n")
    .replace(/\r\n?/gu, "\n");
  const link =
    "mailto:" +
    organizationEmail +
    "?subject=" +
    encodeURIComponent(inquirySubject) +
    "&body=" +
    encodeURIComponent(body.replaceAll("\n", "\r\n"));
  // Some mail handlers truncate long URLs. Offer the whole message for
  // copying instead of silently dropping the end (including the reply email).
  return { message: { body, mailto: link.length <= 1800 ? link : null } };
}
