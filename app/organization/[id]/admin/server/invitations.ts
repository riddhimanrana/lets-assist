"use server";
import {
  isOrganizationEnrollmentPaused,
  ENROLLMENT_PAUSED_MESSAGE,
} from "@/lib/organization/enrollment-admission";

import "server-only";
import { readInvitationPreview } from "@/lib/organization/invitation-preview";

import { createClient } from "@/lib/supabase/server";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { deliverInvitation } from "@/lib/organization/invitation-delivery";
import OrganizationInvitation from "@/emails/organization-invitation";
import type {
  BulkInviteResponse,
  OrganizationInvitationsPage,
  InvitationAcceptancePreview,
} from "@/types/invitation";
import {
  getInvitationExpirationDetails,
  getInvitationBaseUrl,
  normalizeInvitationDuration,
  isInvitationToken,
  type InvitationDuration,
} from "@/lib/organization/invitation-utils";
import { isOrgAdmin } from "./shared";
import {
  directoryUnavailable,
  invitationAccessError,
  readInvitationDirectory,
  sendInvitationList,
} from "@/lib/organization/invitation-batch";

export async function bulkInviteMembers({
  organizationId,
  emails,
  role,
  invitationDuration,
}: {
  organizationId: string;
  emails: string[];
  role: "staff" | "member";
  invitationDuration?: InvitationDuration;
}): Promise<BulkInviteResponse> {
  "use server";
  if (
    !Array.isArray(emails) ||
    emails.some((email) => typeof email !== "string")
  ) {
    return { total: 0, successful: 0, failed: 0, results: [] };
  }
  const fail = (error: string): BulkInviteResponse => ({
    total: emails.length,
    successful: 0,
    failed: emails.length,
    results: emails.map((email) => ({ email, success: false, error })),
  });
  const user = await verifiedActionUser();
  if (!user) return fail("Not authenticated");
  const request = {
    supabase: await createClient(),
    organizationId,
    userId: user.id,
    role,
    invitationDuration: normalizeInvitationDuration(invitationDuration),
  };
  const denied = await invitationAccessError(request);
  if (denied) return fail(denied);
  const directory = await readInvitationDirectory(request);
  if (!directory) return fail(directoryUnavailable);
  return sendInvitationList(
    request,
    directory,
    emails.map((email, i) => ({
      email,
      rowNumber: i + 1,
      fullName: null,
      profileData: {},
    })),
  );
}

// Get organization invitations
export async function getOrganizationInvitations(
  organizationId: string,
  status: "pending" | "accepted" | "expired" | "cancelled" | "all" = "pending",
  page = 1,
  pageSize = 10,
  emailSearch = "",
): Promise<OrganizationInvitationsPage> {
  "use server";
  const supabase = await createClient();
  const user = await verifiedActionUser();
  const safePage = Number.isSafeInteger(page)
    ? Math.max(1, Math.min(page, 100_000))
    : 1;
  const safePageSize = Number.isSafeInteger(pageSize)
    ? Math.max(1, Math.min(pageSize, 50))
    : 10;
  const failed = (error: string): OrganizationInvitationsPage => ({
    invitations: [],
    total: 0,
    page: safePage,
    pageSize: safePageSize,
    totalPages: 1,
    error,
  });
  if (!user || !(await isOrgAdmin(supabase, organizationId, user.id)))
    return failed(
      "Active administrator access is required to view invitations.",
    );
  if (
    typeof emailSearch !== "string" ||
    emailSearch.length > 254 ||
    !["pending", "expired", "cancelled", "accepted", "all"].includes(status)
  )
    return failed("Check your invitation filters.");

  const nowIso = new Date().toISOString();
  const rangeFrom = (safePage - 1) * safePageSize;
  const rangeTo = rangeFrom + safePageSize - 1;

  let query = supabase
    .from("organization_invitations")
    .select(
      "id,email,role,status,invited_full_name,email_delivery_status,last_email_attempt_at,last_email_sent_at,created_at,expires_at",
      { count: "exact" },
    )
    .eq("organization_id", organizationId);
  const term = emailSearch.trim();
  if (term) {
    // PostgREST also treats * as a wildcard in like filters.
    if (term.includes("*"))
      return failed("Use part of an email address without a wildcard.");
    const escaped = term.replace(/[\\%_]/gu, "\\$&");
    query = query.ilike("email", `%${escaped}%`);
  }
  if (status === "pending") {
    query = query.eq("status", "pending").gte("expires_at", nowIso);
  } else if (status === "expired") {
    query = query.or(
      `status.eq.expired,and(status.eq.pending,expires_at.lt.${nowIso})`,
    );
  } else if (status !== "all") {
    query = query.eq("status", status);
  }

  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(rangeFrom, rangeTo);

  if (
    error ||
    !data ||
    count === null ||
    !Number.isSafeInteger(count) ||
    count < 0
  ) {
    return failed("Couldn’t load invitations. Try again.");
  }
  const total = count;
  return {
    invitations: data,
    total,
    page: safePage,
    pageSize: safePageSize,
    totalPages: Math.max(1, Math.ceil(total / safePageSize)),
  };
}

// Cancel an invitation
export async function cancelInvitation(
  invitationId: string,
): Promise<{ success: boolean; error?: string }> {
  "use server";
  if (isOrganizationEnrollmentPaused())
    return { success: false, error: ENROLLMENT_PAUSED_MESSAGE };
  const supabase = await createClient();
  const user = await verifiedActionUser();

  if (!user) {
    return { success: false, error: "Not authenticated" };
  }

  // Get the invitation to verify organization membership
  const { data: invitation } = await supabase
    .from("organization_invitations")
    .select("organization_id, status")
    .eq("id", invitationId)
    .single();

  if (!invitation) {
    return { success: false, error: "Invitation not found" };
  }

  if (invitation.status !== "pending") {
    return { success: false, error: "Can only cancel pending invitations" };
  }

  // Check if user is admin
  const isAdmin = await isOrgAdmin(
    supabase,
    invitation.organization_id,
    user.id,
  );
  if (!isAdmin) {
    return { success: false, error: "Not authorized" };
  }

  const { data: cancelled, error } = await supabase
    .from("organization_invitations")
    .update({ status: "cancelled" })
    .eq("id", invitationId)
    .eq("organization_id", invitation.organization_id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (error || cancelled?.id !== invitationId) {
    return {
      success: false,
      error: "Couldn’t cancel this invitation. Refresh the list.",
    };
  }

  return { success: true };
}

export async function cancelInvitations(params: {
  organizationId: string;
  invitationIds: string[];
}): Promise<{ success: boolean; cancelled: number; error?: string }> {
  "use server";
  const { organizationId, invitationIds } = params;
  const fail = (error: string) => ({ success: false, cancelled: 0, error });
  if (isOrganizationEnrollmentPaused()) return fail(ENROLLMENT_PAUSED_MESSAGE);
  if (
    !Array.isArray(invitationIds) ||
    !invitationIds.length ||
    invitationIds.length > 50 ||
    invitationIds.some((id) => !isInvitationToken(id))
  )
    return fail("Select pending invitations on the current page.");
  const user = await verifiedActionUser();
  const supabase = await createClient();
  if (!user || !(await isOrgAdmin(supabase, organizationId, user.id)))
    return fail("Active administrator access is required.");
  const ids = new Set(invitationIds);
  const { data, error } = await supabase
    .from("organization_invitations")
    .update({ status: "cancelled" })
    .eq("organization_id", organizationId)
    .eq("status", "pending")
    .in("id", [...ids])
    .select("id,status");
  const uncertain = "Couldn’t confirm the cancellations. Refresh the list.";
  if (
    error ||
    !data ||
    data.some((row) => row.status !== "cancelled" || !ids.delete(row.id))
  )
    return fail(uncertain);
  if (ids.size)
    return {
      success: false,
      cancelled: data.length,
      error: `${data.length} of ${invitationIds.length} cancelled. The others changed or are no longer pending.`,
    };
  return { success: true, cancelled: data.length };
}

// Keep the previous action name usable by older clients without granting
// destructive table access or misreporting a cancellation as a deletion.
export async function deleteInvitations(_params: {
  organizationId: string;
  invitationIds: string[];
}): Promise<{ success: boolean; deleted?: number; error?: string }> {
  "use server";
  return {
    success: false,
    error: isOrganizationEnrollmentPaused()
      ? ENROLLMENT_PAUSED_MESSAGE
      : "Invitation history is retained. Cancel pending invitations instead.",
  };
}

export async function resendInvitation(
  invitationId: string,
  invitationDuration?: InvitationDuration,
): Promise<{ success: boolean; error?: string }> {
  "use server";
  const supabase = await createClient();
  const user = await verifiedActionUser();

  if (!user) {
    return { success: false, error: "Not authenticated" };
  }

  // Get the invitation
  const { data: invitation } = await supabase
    .from("organization_invitations")
    .select(
      `
      organization_id, email, role, status, token, invitation_duration, last_email_attempt_at, email_delivery_status,
      organization:organizations!organization_invitations_organization_id_fkey(name, username)
    `,
    )
    .eq("id", invitationId)
    .single();

  if (!invitation) {
    return { success: false, error: "Invitation not found" };
  }

  const status = invitation.status as
    "pending" | "accepted" | "expired" | "cancelled";

  if (status !== "pending" && status !== "expired") {
    return {
      success: false,
      error: "Can only resend pending or expired invitations",
    };
  }

  // Check if user is admin
  const isAdmin = await isOrgAdmin(
    supabase,
    invitation.organization_id,
    user.id,
  );
  if (!isAdmin) {
    return { success: false, error: "Not authorized" };
  }

  // Get inviter profile
  const { data: inviterProfile } = await supabase
    .from("profiles")
    .select("full_name, email")
    .eq("id", user.id)
    .single();

  const inviterName =
    inviterProfile?.full_name || inviterProfile?.email || "An admin";
  const org = Array.isArray(invitation.organization)
    ? invitation.organization[0]
    : invitation.organization;
  if (!org || !invitation.token || !invitation.email)
    return { success: false, error: "Invitation details are unavailable." };

  const resolvedInvitationDuration = normalizeInvitationDuration(
    invitationDuration || invitation.invitation_duration,
  );

  const { expiresAtIso, expiresAtDisplay } = getInvitationExpirationDetails(
    resolvedInvitationDuration,
  );

  // Reissuing a link must never extend the life of a previously shared
  // credential. The delivery claim compares and rotates it atomically.
  const renewedToken = crypto.randomUUID();
  const baseUrl = getInvitationBaseUrl();
  const inviteUrl = `${baseUrl}/organization/join/invite?token=${renewedToken}`;

  // Send email
  return deliverInvitation({
    supabase,
    invitationId,
    previousAttempt: invitation.last_email_attempt_at,
    previousDelivery: invitation.email_delivery_status,
    previousStatus: status,
    renewal: {
      previousToken: invitation.token,
      token: renewedToken,
      invitation_duration: resolvedInvitationDuration,
      expires_at: expiresAtIso,
    },
    email: {
      to: invitation.email,
      subject: `Reminder: You're invited to join ${org.name} on Let's Assist`,
      react: OrganizationInvitation({
        organizationName: org.name,
        organizationUsername: org.username,
        inviterName,
        role: invitation.role as "staff" | "member",
        inviteUrl,
        expiresAt: expiresAtDisplay,
      }),
      type: "transactional",
    },
  });
}

// Get invitation by token (for public access during acceptance)
export async function getInvitationByToken(
  token: string,
): Promise<InvitationAcceptancePreview | null> {
  "use server";
  return readInvitationPreview(token);
}
