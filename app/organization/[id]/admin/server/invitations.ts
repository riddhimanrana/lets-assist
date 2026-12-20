"use server";
import {
  isOrganizationEnrollmentPaused,
  ENROLLMENT_PAUSED_MESSAGE,
} from "@/lib/organization/enrollment-admission";
import { safeConsole } from "@/lib/safe-console";

import "server-only";

import { createClient } from "@/lib/supabase/server";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import {
  invitationPreview,
  type InvitationPreview,
  type InvitationPreviewRow,
} from "@/lib/organization/invitation-preview";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { deliverInvitation } from "@/lib/organization/invitation-delivery";
import {
  findInvitationConflicts,
  invitationEmail,
  sendOrganizationInvitations,
} from "@/lib/organization/invitation-delivery-batch";
import {
  MANUAL_INVITE_LIMIT,
  invitationAddress,
} from "@/lib/organization/invitation-delivery-addresses";
import type {
  InvitationHistoryFilter,
  BulkInviteResponse,
  OrganizationInvitationsPage,
} from "@/types/invitation";
import {
  getInvitationExpirationDetails,
  normalizeInvitationDuration,
  isInvitationToken,
  type InvitationDuration,
} from "@/lib/organization/invitation-utils";
import { isOrgAdmin } from "./shared";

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
  const { user } = await getAuthUser();
  const addresses = Array.isArray(emails) ? emails : [];
  const reject = (error: string): BulkInviteResponse => ({
    total: addresses.length,
    successful: 0,
    failed: addresses.length,
    results: addresses.map((email) => ({
      email: typeof email === "string" ? email : "",
      success: false,
      error,
    })),
  });
  if (!user) return reject("Not authenticated");
  if (isOrganizationEnrollmentPaused())
    return reject(ENROLLMENT_PAUSED_MESSAGE);
  if (role !== "member" && role !== "staff")
    return reject("Choose members or staff.");
  if (!addresses.length || addresses.length > MANUAL_INVITE_LIMIT)
    return reject(
      `Paste up to ${MANUAL_INVITE_LIMIT} addresses or upload a file.`,
    );
  const supabase = await createClient();
  if (!(await isOrgAdmin(supabase, organizationId, user.id)))
    return reject(
      "Only active organization administrators can send invitations.",
    );

  const [{ data: organization }, { data: profile }] = await Promise.all([
    supabase
      .from("organizations")
      .select("id, name, username")
      .eq("id", organizationId)
      .single(),
    supabase
      .from("profiles")
      .select("full_name, email")
      .eq("id", user.id)
      .single(),
  ]);
  if (!organization) return reject("Organization not found");
  return sendOrganizationInvitations({
    supabase,
    organization,
    invitedBy: user.id,
    inviterName: profile?.full_name || profile?.email || "An admin",
    role,
    invitationDuration: normalizeInvitationDuration(invitationDuration),
    contacts: addresses.map((email) => ({ email })),
  });
}

export async function getOrganizationInvitations(
  organizationId: string,
  status: InvitationHistoryFilter = "pending",
  page = 1,
  pageSize = 10,
  search = "",
): Promise<OrganizationInvitationsPage> {
  "use server";
  const safePage = Number.isSafeInteger(page) ? Math.max(1, page) : 1;
  const safePageSize = Number.isSafeInteger(pageSize)
    ? Math.min(Math.max(1, pageSize), 50)
    : 10;
  const unavailable = (error: string): OrganizationInvitationsPage => ({
    invitations: [],
    total: 0,
    page: safePage,
    pageSize: safePageSize,
    totalPages: 1,
    error,
  });
  const supabase = await createClient();
  const { user } = await getAuthUser();
  if (!user || !(await isOrgAdmin(supabase, organizationId, user.id))) {
    return unavailable(
      "Sign in as an active organization administrator to view invitation history.",
    );
  }
  if (
    typeof search !== "string" ||
    search.length > 254 ||
    search.includes("*")
  ) {
    return unavailable(
      "Search using part of an email address without wildcards.",
    );
  }
  const nowIso = new Date().toISOString();
  const rangeFrom = (safePage - 1) * safePageSize;
  let query = supabase
    .from("organization_invitations")
    .select(
      "id, email, role, status, invited_full_name, expires_at, created_at, last_email_attempt_at, last_email_sent_at, email_delivery_status, email_delivery_error",
      { count: "exact" },
    )
    .eq("organization_id", organizationId);
  if (status === "pending") {
    query = query.eq("status", "pending").gt("expires_at", nowIso);
  } else if (status === "expired") {
    query = query.or(
      `status.eq.expired,and(status.eq.pending,expires_at.lte.${nowIso})`,
    );
  } else if (status === "attention") {
    query = query
      .in("status", ["expired", "pending"])
      .neq("email_delivery_status", "sent");
  } else if (status !== "all") {
    query = query.eq("status", status);
  }
  if (search.trim()) {
    const literal = search.trim().replace(/[\\_%]/gu, "\\$&");
    query = query.ilike("email", `%${literal}%`);
  }
  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(rangeFrom, rangeFrom + safePageSize - 1);
  // Rows can leave the last page when an invitation is cancelled or renewed.
  if (error?.code === "PGRST103" && safePage > 1)
    return getOrganizationInvitations(
      organizationId,
      status,
      1,
      safePageSize,
      search,
    );
  if (error || !data || count === null) {
    safeConsole.error("Error fetching invitations:", error?.code);
    return unavailable(
      "Could not load invitation history. Refresh to try again.",
    );
  }
  return {
    invitations: data,
    total: count,
    page: safePage,
    pageSize: safePageSize,
    totalPages: Math.max(1, Math.ceil(count / safePageSize)),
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
  const { user } = await getAuthUser();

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

  if (error) {
    return {
      success: false,
      error: "Could not cancel this invitation. Refresh the list.",
    };
  }
  if (!cancelled) {
    return {
      success: false,
      error: "Could not cancel this invitation. Refresh the list.",
    };
  }

  return { success: true };
}

export async function cancelInvitations(params: {
  organizationId: string;
  invitationIds: string[];
}): Promise<{ success: boolean; cancelled?: number; error?: string }> {
  if (isOrganizationEnrollmentPaused())
    return { success: false, error: ENROLLMENT_PAUSED_MESSAGE };
  const { organizationId, invitationIds } = params;
  if (
    !Array.isArray(invitationIds) ||
    !invitationIds.length ||
    invitationIds.length > 50 ||
    !invitationIds.every((id) => typeof id === "string" && id.length > 0)
  ) {
    return { success: false, error: "Choose up to 50 pending invitations." };
  }
  const { user } = await getAuthUser();
  const supabase = await createClient();
  if (!user || !(await isOrgAdmin(supabase, organizationId, user.id)))
    return { success: false, error: "Not authorized" };
  const { data, error } = await supabase
    .from("organization_invitations")
    .update({ status: "cancelled" })
    .eq("organization_id", organizationId)
    .eq("status", "pending")
    .in("id", [...new Set(invitationIds)])
    .select("id");
  if (error || !data?.length)
    return {
      success: false,
      error:
        "No invitations were cancelled. Refresh to check their current status.",
    };
  return { success: true, cancelled: data.length };
}

// Older clients may still request deletion. Never silently change this into
// cancellation or report removed rows when the database retains the history.
export async function deleteInvitations(_params: {
  organizationId: string;
  invitationIds: string[];
}): Promise<{ success: boolean; deleted?: number; error?: string }> {
  return {
    success: false,
    error: isOrganizationEnrollmentPaused()
      ? ENROLLMENT_PAUSED_MESSAGE
      : "Invitation history is retained. Refresh to cancel pending invitations.",
  };
}

// Resend an invitation email
export async function resendInvitation(
  invitationId: string,
  invitationDuration?: InvitationDuration,
): Promise<{ success: boolean; error?: string }> {
  "use server";
  if (isOrganizationEnrollmentPaused())
    return { success: false, error: ENROLLMENT_PAUSED_MESSAGE };
  const supabase = await createClient();
  const { user } = await getAuthUser();

  if (!user) {
    return { success: false, error: "Not authenticated" };
  }

  // Get the invitation
  const { data: invitation } = await supabase
    .from("organization_invitations")
    .select(
      `
      id, email, token, organization_id, role, invited_full_name, status, invitation_duration, last_email_attempt_at, email_delivery_status,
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
  const email = invitationAddress(invitation.email);
  if (
    !org ||
    !email ||
    !isInvitationToken(invitation.token) ||
    !["member", "staff"].includes(invitation.role)
  ) {
    return {
      success: false,
      error: "Check the invitation details before resending.",
    };
  }
  const resolvedInvitationDuration = normalizeInvitationDuration(
    invitationDuration || invitation.invitation_duration,
  );
  const conflicts = await findInvitationConflicts(
    supabase,
    invitation.organization_id,
    [email],
    { id: invitationId, role: invitation.role },
  );
  if (!conflicts || conflicts.has(email))
    return {
      success: false,
      error:
        conflicts?.get(email) ??
        "Could not check existing members and invitations. Try again.",
    };
  const { expiresAtIso, expiresAtDate } = getInvitationExpirationDetails(
    resolvedInvitationDuration,
  );
  return deliverInvitation({
    supabase,
    invitationId,
    previousAttempt: invitation.last_email_attempt_at,
    previousDelivery: invitation.email_delivery_status,
    previousStatus: status,
    renewal: {
      invitation_duration: resolvedInvitationDuration,
      expires_at: expiresAtIso,
    },
    email: invitationEmail({
      organization: { ...org, id: invitation.organization_id },
      contact: { email, fullName: invitation.invited_full_name },
      inviterName,
      role: invitation.role,
      token: invitation.token,
      expiresAt: expiresAtDate,
      reminder: true,
    }),
  });
}

// Get invitation by token (for public access during acceptance)
export async function getInvitationByToken(
  token: string,
): Promise<InvitationPreview | null> {
  "use server";
  if (!isInvitationToken(token)) return null;
  const supabase = await createClient({ invitationToken: token });

  const [{ data, error }, auth] = await Promise.all([
    supabase
      .from("organization_invitations")
      .select(
        `email, role, status, accepted_by, expires_at,
         organization:organizations!organization_invitations_organization_id_fkey(name, username, logo_url)`,
      )
      .eq("token", token)
      .maybeSingle<InvitationPreviewRow>(),
    getAuthUser({ sensitive: true }),
  ]);
  if (error || (auth.error && !isAuthSessionMissingError(auth.error)))
    return { state: "unavailable" };
  return data ? invitationPreview(data, auth.user) : null;
}
