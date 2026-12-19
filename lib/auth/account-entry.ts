import { normalizeRedirectPath } from "@/app/signup/redirect-utils";
import { isInvitationToken } from "@/lib/organization/invitation-utils";

type Param = string | string[] | undefined;
export type EntryQuery = Partial<
  Record<
    | "invite_token"
    | "member_token"
    | "token"
    | "staff_token"
    | "org"
    | "redirect"
    | "email",
    Param
  >
>;

export const memberReviewPath = "/organization/join/invite";
export const staffReviewPath = "/organization/join/staff";

export function staffInvitationPath(token: unknown, organization: unknown) {
  if (
    !isInvitationToken(token) ||
    typeof organization !== "string" ||
    !organization ||
    organization.length > 128
  )
    return staffReviewPath;
  return `${staffReviewPath}?${new URLSearchParams({ token, org: organization })}`;
}

/** Legacy invitation links, provider callbacks and MFA must agree on which
 * invitation will be reviewed. Reject conflicting or repeated credentials. */
export function invitationPath(query: EntryQuery): string | null {
  const tokens = [query.invite_token, query.member_token, query.token].filter(
    (value) => value !== undefined,
  );
  if (query.staff_token !== undefined) {
    return tokens.length
      ? staffReviewPath
      : staffInvitationPath(query.staff_token, query.org);
  }
  if (!tokens.length) return null;
  const [token] = tokens;
  if (!isInvitationToken(token) || !tokens.every((value) => value === token))
    return memberReviewPath;
  return `${memberReviewPath}?token=${token}`;
}

export function invitationPathFromSearch(search = "") {
  const query = new URLSearchParams(search);
  const read = (name: string) => {
    const values = query.getAll(name);
    return values.length > 1 ? values : values[0];
  };
  return invitationPath({
    invite_token: read("invite_token"),
    member_token: read("member_token"),
    token: read("token"),
    staff_token: read("staff_token"),
    org: read("org"),
  });
}

export function resolveAccountEntry(query: EntryQuery) {
  const direct = invitationPath(query);
  const redirectPath = direct ?? normalizeRedirectPath(query.redirect) ?? "";
  const url = new URL(redirectPath || "/", "https://lets-assist.invalid");
  const member = url.pathname === memberReviewPath;
  const invitation = member || url.pathname === staffReviewPath;
  const tokens = member ? url.searchParams.getAll("token") : [];
  const token =
    tokens.length === 1 && isInvitationToken(tokens[0]) ? tokens[0] : undefined;
  return {
    redirectPath,
    invitation,
    token,
    // New links never carry the email. An address supplied with an old
    // invitation must not override the current recipient.
    email:
      !invitation &&
      typeof query.email === "string" &&
      query.email.length <= 254
        ? query.email.trim()
        : undefined,
  };
}

export function accountSwitchHref(
  page: "/login" | "/signup",
  destination?: string,
  email?: string,
) {
  const { redirectPath, invitation } = resolveAccountEntry({
    redirect: destination,
  });
  const params = new URLSearchParams();
  if (redirectPath) params.set("redirect", redirectPath);
  if (!invitation && email) params.set("email", email);
  return params.size ? `${page}?${params}` : page;
}
