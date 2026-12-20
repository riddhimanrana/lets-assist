import { normalizeRedirectPath } from "@/app/signup/redirect-utils";
import { isInvitationToken } from "./invitation-utils";

export type InvitationPreviewRow = {
  email: string;
  role: "staff" | "member";
  status: "pending" | "accepted" | "cancelled" | "expired";
  accepted_by: string | null;
  expires_at: string;
  organization: {
    name: string;
    username: string;
    logo_url: string | null;
  } | null;
};

export type InvitationPreview =
  | { state: "unavailable" | "expired" | "cancelled" | "used" }
  | { state: "accepted"; username: string }
  | {
      state: "signed-out" | "wrong-account" | "ready";
      organization: NonNullable<InvitationPreviewRow["organization"]>;
      role: InvitationPreviewRow["role"];
      expiresAt: string;
      accountEmail: string | null;
    };

// The token grants a preview. It does not verify ownership of the mailbox.
export function invitationPreview(
  row: InvitationPreviewRow,
  viewer: { id: string; email?: string | null } | null,
  now = Date.now(),
): InvitationPreview {
  if (row.status === "accepted") {
    return viewer && row.accepted_by === viewer.id && row.organization
      ? { state: "accepted", username: row.organization.username }
      : { state: "used" };
  }
  if (row.status === "cancelled") return { state: "cancelled" };
  const expiry = Date.parse(row.expires_at);
  if (row.status === "expired" || expiry <= now) return { state: "expired" };
  if (row.status !== "pending" || !row.organization || !Number.isFinite(expiry))
    return { state: "unavailable" };

  const accountEmail = viewer?.email?.trim() || null;
  return {
    state: !viewer
      ? "signed-out"
      : accountEmail &&
          accountEmail.toLowerCase() === row.email.trim().toLowerCase()
        ? "ready"
        : "wrong-account",
    organization: row.organization,
    role: row.role,
    expiresAt: row.expires_at,
    accountEmail,
  };
}

export function invitationPath(token: string) {
  return `/organization/join/invite?${new URLSearchParams({ token })}`;
}

// Older emails used a token parameter on the auth page itself. Route them
// through the same destination as Google, password login and email verification.
export function authContinuation(params: {
  redirect?: string;
  invite_token?: string;
  member_token?: string;
  token?: string;
  staff_token?: string;
  org?: string;
  email?: string;
}) {
  const token = params.invite_token || params.member_token || params.token;
  const legacyInvitation = !params.staff_token && isInvitationToken(token);
  const destination = legacyInvitation
    ? invitationPath(token)
    : typeof params.redirect === "string"
      ? (normalizeRedirectPath(params.redirect) ?? "")
      : "";
  const invitation =
    !params.staff_token && destination.startsWith("/organization/join/invite?");
  return {
    destination,
    invitation,
    email:
      !invitation && typeof params.email === "string"
        ? params.email
        : undefined,
  };
}
