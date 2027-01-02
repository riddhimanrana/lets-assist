export const contactAddress = "contact@lets-assist.com";

export const volunteerRanges = [
  "Under 25",
  "25 to 99",
  "100 to 499",
  "500+",
] as const;

export function prepareRequest(form: FormData, volunteers: string) {
  const read = (key: string) => String(form.get(key) ?? "").trim();
  const organization = read("organization");
  const name = read("name");
  const email = read("email");
  const useCase = read("useCase");
  const source = read("heardAboutUs");
  if (!name || !email || !organization || !useCase || !volunteers) return null;

  const title = "Organization setup request";
  const message = [
    `Organization: ${organization}`,
    `Contact: ${name}`,
    `Email: ${email}`,
    `Monthly volunteers: ${volunteers}`,
    ...(source ? [`How we heard about Let's Assist: ${source}`] : []),
    "",
    useCase,
  ].join("\n");
  const body = encodeURIComponent(
    message.replace(/\r?\n/g, "\r\n").toWellFormed(),
  );
  const href = `mailto:${contactAddress}?subject=${encodeURIComponent(title)}&body=${body}`;
  // Some mail clients truncate long links. Keep the full copyable draft instead.
  return { email, title, message, href: href.length <= 1900 ? href : null };
}
