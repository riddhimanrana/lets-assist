/** Keep the one address separator literal. Never decode user-provided escapes. */
export function coordinatorMailto(
  email: string | null | undefined,
  subject: string,
): string | null {
  if (!email || /[\s,;:<>]/u.test(email)) return null;
  const [name, domain, extra] = email.split("@");
  if (!name || !domain || extra !== undefined) return null;

  const recipient = `${encodeURIComponent(name)}@${encodeURIComponent(domain)}`;
  const singleLine = subject.replace(/[\r\n]+/g, " ");
  return `mailto:${recipient}?subject=${encodeURIComponent(singleLine)}`;
}
