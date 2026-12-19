import "server-only";
import { createInvitationPreviewClient } from "@/lib/supabase/invitation-client";
import { isInvitationToken } from "./invitation-utils";
import type { InvitationAcceptancePreview } from "@/types/invitation";

/** The bearer may see the destination and address of an active invitation.
 * Profile details are imported only after the recipient proves ownership. */
export async function readInvitationPreview(
  token: string,
): Promise<InvitationAcceptancePreview | null> {
  if (!isInvitationToken(token)) return null;
  const supabase = createInvitationPreviewClient(token);
  const { data, error } = await supabase
    .from("organization_invitations")
    .select(
      `
      email, role, status, expires_at,
      organization:organizations!organization_invitations_organization_id_fkey(name, username, logo_url)
    `,
    )
    .eq("token", token)
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (
    error ||
    !data ||
    data.status !== "pending" ||
    !(Date.parse(data.expires_at) > Date.now())
  )
    return null;

  const organization = Array.isArray(data.organization)
    ? data.organization[0]
    : data.organization;
  return {
    email: data.email,
    role: data.role,
    status: data.status,
    expires_at: data.expires_at,
    organization,
  };
}

export async function accountEntryEmail(
  entry: { token?: string; email?: string },
  expectedOrganization: unknown,
) {
  if (!entry.token) return entry.email;
  const preview = await readInvitationPreview(entry.token);
  if (
    !preview ||
    (expectedOrganization !== undefined &&
      expectedOrganization !== preview.organization?.username)
  )
    return undefined;
  return preview.email;
}
