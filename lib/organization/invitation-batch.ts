import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ContactImportParsedRow,
  ContactImportRole,
} from "@/types/contact-import";
import type { BulkInviteResponse, BulkInviteResult } from "@/types/invitation";
import { isValidEmail } from "@/utils/email-parser";
import OrganizationInvitation from "@/emails/organization-invitation";
import { hasActiveOrganizationAdminMembership } from "./active-membership";
import {
  isOrganizationEnrollmentPaused,
  ENROLLMENT_PAUSED_MESSAGE,
} from "./enrollment-admission";
import { deliverInvitation } from "./invitation-delivery";
import {
  getInvitationBaseUrl,
  getInvitationExpirationDetails,
  type InvitationDuration,
} from "./invitation-utils";
import {
  createReportSourceBudget,
  readReportSourcePages,
  REPORT_SOURCE_MAX_RECORDS,
} from "./report/source-pages";

export interface InvitationRequest {
  supabase: SupabaseClient;
  organizationId: string;
  userId: string;
  role: ContactImportRole;
  invitationDuration: InvitationDuration;
}

type ExistingInvitation = {
  id: string;
  email: string;
  import_job_id: string | null;
  email_delivery_status: string;
};

type Membership = {
  id: string;
  profiles: { email: string | null } | { email: string | null }[] | null;
};

export interface InvitationDirectory {
  organization: { id: string; name: string; username: string };
  members: Set<string>;
  pending: Map<string, ExistingInvitation>;
}

export const adminRequired =
  "Only active organization admins can send invitations.";
export const directoryUnavailable =
  "Couldn’t verify existing members and invitations. Refresh and try again.";

export async function invitationAccessError({
  supabase,
  organizationId,
  userId,
  role,
}: InvitationRequest) {
  if (isOrganizationEnrollmentPaused()) return ENROLLMENT_PAUSED_MESSAGE;
  if (role !== "member" && role !== "staff")
    return "Choose member or staff access.";
  return (await hasActiveOrganizationAdminMembership(
    supabase,
    organizationId,
    userId,
  ))
    ? null
    : adminRequired;
}

/** Private to active admins. Page both sources to avoid sending on a partial list. */
export async function readInvitationDirectory(
  request: InvitationRequest,
): Promise<InvitationDirectory | null> {
  const { supabase, organizationId } = request;
  try {
    const [org, members, pending] = await Promise.all([
      supabase
        .from("organizations")
        .select("id, name, username")
        .eq("id", organizationId)
        .single(),
      readReportSourcePages<Membership>((after, limit) => {
        const query = supabase
          .from("organization_members")
          .select("id, profiles(email)", after ? {} : { count: "exact" })
          .eq("organization_id", organizationId)
          .order("id")
          .limit(limit);
        return after ? query.gt("id", after) : query;
      }, createReportSourceBudget(REPORT_SOURCE_MAX_RECORDS)),
      readReportSourcePages<ExistingInvitation>((after, limit) => {
        const query = supabase
          .from("organization_invitations")
          .select(
            "id,email,import_job_id,email_delivery_status",
            after ? {} : { count: "exact" },
          )
          .eq("organization_id", organizationId)
          .eq("status", "pending")
          .order("id")
          .limit(limit);
        return after ? query.gt("id", after) : query;
      }, createReportSourceBudget(REPORT_SOURCE_MAX_RECORDS)),
    ]);
    if (
      org.error ||
      org.data?.id !== organizationId ||
      (await invitationAccessError(request))
    )
      return null;
    const emails = new Set<string>();
    for (const row of members) {
      const profile = Array.isArray(row.profiles)
        ? row.profiles[0]
        : row.profiles;
      if (!profile) return null;
      if (profile.email) emails.add(profile.email.trim().toLowerCase());
    }
    return {
      organization: org.data,
      members: emails,
      pending: new Map(
        pending.map((invitation) => [
          invitation.email.trim().toLowerCase(),
          invitation,
        ]),
      ),
    };
  } catch {
    return null;
  }
}

export function invitationSkipReason(
  directory: InvitationDirectory,
  email: string,
) {
  if (!isValidEmail(email)) return "Invalid email address";
  if (directory.members.has(email)) return "Already a member";
  if (directory.pending.has(email)) return "Already has a pending invitation";
  return null;
}

type InvitationOutcome = BulkInviteResult & {
  status: "invited" | "skipped" | "failed";
};

/** The database's unique pending invitation serializes overlapping lists.
 * Only a persisted provider acceptance can restore a lost job-row receipt. */
export async function createInvitationSender(
  request: InvitationRequest,
  directory: InvitationDirectory,
  importJobId?: string,
) {
  const { supabase, userId, organizationId, role, invitationDuration } =
    request;
  const { organization } = directory;
  const { data: inviter } = await supabase
    .from("profiles")
    .select("full_name, email")
    .eq("id", userId)
    .maybeSingle();
  const inviterName = inviter?.full_name || inviter?.email || "An admin";
  const baseUrl = getInvitationBaseUrl();
  const { expiresAtDisplay, expiresAtIso } =
    getInvitationExpirationDetails(invitationDuration);
  return async (row: ContactImportParsedRow): Promise<InvitationOutcome> => {
    const email = row.email.trim().toLowerCase();
    if (
      organization.id !== organizationId ||
      (role !== "member" && role !== "staff") ||
      isOrganizationEnrollmentPaused()
    ) {
      return {
        email,
        status: "failed",
        success: false,
        error: "Invitation access changed. Refresh the list.",
      };
    }
    const previous = directory.pending.get(email);
    if (importJobId && previous?.import_job_id === importJobId) {
      if (previous.email_delivery_status === "sent")
        return {
          email,
          status: "invited",
          success: true,
          invitationId: previous.id,
        };
      return {
        email,
        status: "failed",
        success: false,
        invitationId: previous.id,
        error:
          "An invitation already exists for this import. Check delivery before resending.",
      };
    }
    const skipped = invitationSkipReason(directory, email);
    if (skipped)
      return { email, status: "skipped", success: false, error: skipped };
    const { data: invitation, error } = await supabase
      .from("organization_invitations")
      .insert({
        organization_id: organizationId,
        email,
        role,
        invited_by: userId,
        invitation_duration: invitationDuration,
        expires_at: expiresAtIso,
        import_job_id: importJobId ?? null,
        invited_full_name: row.fullName,
        invited_phone: row.profileData.phone || null,
        invited_profile_data: row.profileData,
      })
      .select("id, token")
      .single();
    if (error?.code === "23505")
      return {
        email,
        status: "skipped",
        success: false,
        error: "Already has a pending invitation",
      };
    if (error || !invitation?.id || !invitation.token)
      return {
        email,
        status: "failed",
        success: false,
        error:
          "Couldn’t confirm the invitation. Check the list before retrying.",
      };
    directory.pending.set(email, {
      id: invitation.id,
      email,
      import_job_id: importJobId ?? null,
      email_delivery_status: "pending",
    });
    const result = await deliverInvitation({
      supabase,
      invitationId: invitation.id,
      email: {
        to: email,
        subject: `You're invited to join ${organization.name} on Let's Assist`,
        react: OrganizationInvitation({
          organizationName: organization.name,
          organizationUsername: organization.username,
          inviterName,
          recipientName: row.fullName,
          role,
          inviteUrl: `${baseUrl}/organization/join/invite?token=${invitation.token}`,
          expiresAt: expiresAtDisplay,
        }),
        type: "transactional",
      },
    });
    return result.success
      ? { email, status: "invited", success: true, invitationId: invitation.id }
      : {
          email,
          status: "failed",
          success: false,
          error: result.error,
          invitationId: invitation.id,
        };
  };
}

export async function sendInvitationList(
  request: InvitationRequest,
  directory: InvitationDirectory,
  rows: ContactImportParsedRow[],
): Promise<BulkInviteResponse> {
  const send = await createInvitationSender(request, directory);
  const results: BulkInviteResult[] = [];
  for (const row of rows) {
    const { email, success, error, invitationId } = await send(row);
    results.push({
      email,
      success,
      ...(error && { error }),
      ...(invitationId && { invitationId }),
    });
  }
  const successful = results.filter((row) => row.success).length;
  return {
    total: rows.length,
    successful,
    failed: rows.length - successful,
    results,
  };
}
