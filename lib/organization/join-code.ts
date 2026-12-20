export type JoinCodeTarget = { code: string; organizationId?: string };

export function normalizeJoinCode(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 40) return null;
  const match = /^(\d{3})(?:\s*[-–]?\s*)(\d{3})$/u.exec(value.trim());
  return match ? match[1] + match[2] : null;
}

export function organizationJoinPath({ code, organizationId }: JoinCodeTarget) {
  const query = new URLSearchParams({ code });
  if (organizationId) query.set("org", organizationId);
  return `/organization/join?${query}`;
}

/** Parse only local membership links. Never navigate to pasted input. */
export function readJoinInput(
  value: string,
  origin: string,
  organizationId?: string,
): { target: JoinCodeTarget } | { error: string } {
  const raw = value.trim();
  let code = normalizeJoinCode(raw);
  let boundId = organizationId;
  if (!code && /^https?:\/\//i.test(raw)) {
    const invalid = {
      error:
        "Paste a join link from this site or enter the six digits instead.",
    };
    if (!URL.canParse(raw)) return invalid;
    const url = new URL(raw);
    if (url.origin !== origin || url.username || url.password) return invalid;
    if (url.pathname === "/organization/join/invite") {
      return {
        error: "Open the invitation directly from your email to use it.",
      };
    }
    const params = url.searchParams;
    if (
      url.pathname !== "/organization/join" ||
      params.getAll("code").length !== 1 ||
      params.getAll("org").length > 1
    )
      return invalid;
    const id = params.get("org");
    if (id !== null) {
      if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id))
        return invalid;
      if (organizationId && id !== organizationId)
        return {
          error:
            "That link is for a different organization. Check the link with your organizer.",
        };
      boundId = id;
    }
    code = normalizeJoinCode(params.get("code"));
    if (!code) return invalid;
  }
  if (!code) {
    return {
      error: /[a-z]/i.test(raw)
        ? "Organization codes have six digits. For a class code, use the class link from your school."
        : "Enter all six digits, including any zeros at the start.",
    };
  }
  return { target: { code, organizationId: boundId } };
}
