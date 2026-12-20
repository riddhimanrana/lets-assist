import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BulkInviteResult, BulkInviteResponse } from "@/types/invitation";
import type { ContactImportRole } from "@/types/contact-import";
import OrganizationInvitation from "@/emails/organization-invitation";
import {
  ENROLLMENT_PAUSED_MESSAGE,
  isOrganizationEnrollmentPaused,
} from "./enrollment-admission";
import { invitationAddress } from "./invitation-delivery-addresses";
import { deliverInvitation } from "./invitation-delivery";
import {
  getInvitationBaseUrl,
  getInvitationExpirationDetails,
  type InvitationDuration,
} from "./invitation-utils";

type Contact = {
  email: string;
  fullName?: string | null;
  profileData?: Record<string, string> | null;
};

type SendOptions = {
  supabase: SupabaseClient;
  organization: { id: string; name: string; username: string };
  invitedBy: string | null;
  inviterName: string;
  role: ContactImportRole;
  invitationDuration: InvitationDuration;
  contacts: Contact[];
  importJobId?: string;
  recordResult?: (index: number, result: BulkInviteResult) => Promise<void>;
};

// Small lists keep the PostgREST URL bounded even for long addresses. Restrict
// reads to recipients in this batch instead of downloading an entire roster.
const LOOKUP_SIZE = 20;
export async function findInvitationConflicts(
  supabase: SupabaseClient,
  organizationId: string,
  addresses: string[],
  reminder?: { id: string; role: ContactImportRole },
) {
  const reasons = new Map<string, string>();
  if (!addresses.length) return reasons;
  let pendingQuery = supabase
    .from("organization_invitations")
    .select("email, expires_at")
    .eq("organization_id", organizationId)
    .eq("status", "pending")
    .in("email", addresses);
  if (reminder) pendingQuery = pendingQuery.neq("id", reminder.id);
  // The Postgres array parser consumes the first slash before ILIKE
  // sees the escape for a literal underscore or percent sign.
  const patterns = addresses.map((address) =>
    address.replace(/[_%]/gu, "\\\\$&"),
  );
  const [members, pending] = await Promise.all([
    supabase
      .from("organization_members")
      .select("status, role, profiles!inner(email)")
      .eq("organization_id", organizationId)
      .ilikeAnyOf("profiles.email", patterns),
    pendingQuery,
  ]);
  if (members.error || pending.error || !members.data || !pending.data)
    return null;
  for (const invitation of pending.data) {
    reasons.set(
      invitation.email.toLowerCase(),
      Date.parse(invitation.expires_at) <= Date.now()
        ? "This invitation expired. Find it under Expired in invitation history to resend it."
        : "Already invited. Check invitation history to see the email status or resend.",
    );
  }
  for (const member of members.data) {
    // A code join creates a member and leaves a staff invitation open.
    // Only accepting that invitation can grant the additional access.
    if (
      reminder?.role === "staff" &&
      member.status === "active" &&
      member.role === "member"
    )
      continue;
    const profile = Array.isArray(member.profiles)
      ? member.profiles[0]
      : member.profiles;
    if (profile?.email)
      reasons.set(
        profile.email.trim().toLowerCase(),
        member.status === "active"
          ? "Already a member of this organization."
          : "Membership is inactive. Review it in Members before inviting again.",
      );
  }
  return reasons;
}

export function invitationEmail({
  organization,
  inviterName,
  contact,
  role,
  token,
  expiresAt,
  reminder = false,
}: Pick<SendOptions, "organization" | "inviterName" | "role"> & {
  contact: Contact;
  token: string;
  expiresAt: Date;
  reminder?: boolean;
}) {
  return {
    to: contact.email,
    subject: `${reminder ? "Reminder: " : ""}You're invited to join ${organization.name} on Let's Assist`,
    react: OrganizationInvitation({
      organizationName: organization.name,
      organizationUsername: organization.username,
      inviterName,
      recipientName: contact.fullName,
      role,
      inviteUrl: `${getInvitationBaseUrl()}/organization/join/invite?token=${encodeURIComponent(token)}`,
      expiresAt:
        expiresAt.toLocaleString("en-US", {
          dateStyle: "long",
          timeStyle: "short",
          timeZone: "UTC",
        }) + " UTC",
    }),
    type: "transactional" as const,
  };
}

async function sendOne(
  options: SendOptions,
  contact: Contact,
): Promise<BulkInviteResult> {
  const {
    supabase,
    organization,
    invitationDuration,
    invitedBy,
    role,
    importJobId,
  } = options;
  const { email } = contact;
  const { expiresAtDate, expiresAtIso } =
    getInvitationExpirationDetails(invitationDuration);
  const { data, error } = await supabase
    .from("organization_invitations")
    .insert({
      organization_id: organization.id,
      email,
      role,
      invited_by: invitedBy,
      invitation_duration: invitationDuration,
      expires_at: expiresAtIso,
      ...(importJobId ? { import_job_id: importJobId } : {}),
      ...(contact.profileData !== undefined
        ? {
            invited_full_name: contact.fullName ?? null,
            invited_phone: contact.profileData?.phone || null,
            invited_profile_data: contact.profileData || {},
          }
        : {}),
    })
    .select("id, token")
    .single();
  if (error || !data) {
    const duplicate = error?.code === "23505";
    return {
      email,
      success: false,
      skipped: duplicate,
      error: duplicate
        ? "Already invited. Check invitation history before resending."
        : "Could not create the invitation. Check invitation history before retrying.",
    };
  }
  const result = await deliverInvitation({
    supabase,
    invitationId: data.id,
    email: invitationEmail({
      organization,
      inviterName: options.inviterName,
      contact,
      role,
      token: data.token,
      expiresAt: expiresAtDate,
    }),
  });
  return { email, invitationId: data.id, ...result };
}

/** Manual, direct file and queued file sends share the same checks and receipts. */
export async function sendOrganizationInvitations(
  options: SendOptions,
): Promise<BulkInviteResponse> {
  const { supabase, organization, contacts, role, recordResult } = options;
  const seen = new Set<string>();
  const results: BulkInviteResult[] = [];
  let successful = 0;
  for (let index = 0; index < contacts.length; index += LOOKUP_SIZE) {
    const chunk = contacts.slice(index, index + LOOKUP_SIZE);
    const normalized = chunk.map((contact) => invitationAddress(contact.email));
    const existing = await findInvitationConflicts(
      supabase,
      organization.id,
      normalized.filter((email): email is string => Boolean(email)),
    );
    for (const [offset, contact] of chunk.entries()) {
      const email = normalized[offset];
      let result: BulkInviteResult;
      if (!email)
        result = {
          email: typeof contact.email === "string" ? contact.email : "",
          success: false,
          error: "Invalid email address.",
        };
      else if (role !== "member" && role !== "staff")
        result = { email, success: false, error: "Choose members or staff." };
      else if (isOrganizationEnrollmentPaused())
        result = { email, success: false, error: ENROLLMENT_PAUSED_MESSAGE };
      else if (seen.has(email) || existing?.has(email))
        result = {
          email,
          success: false,
          skipped: true,
          error: seen.has(email)
            ? "Duplicate address in this list."
            : existing?.get(email),
        };
      else if (!existing)
        result = {
          email,
          success: false,
          error: "Could not check existing members and invitations. Try again.",
        };
      else result = await sendOne(options, { ...contact, email });
      if (email) seen.add(email);
      if (result.success) successful++;
      results.push(result);
      await recordResult?.(index + offset, result);
    }
  }
  return {
    total: results.length,
    successful,
    failed: results.length - successful,
    results,
  };
}
