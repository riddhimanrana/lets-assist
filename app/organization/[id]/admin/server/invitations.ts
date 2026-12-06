"use server";
import {
  isOrganizationEnrollmentPaused,
  ENROLLMENT_PAUSED_MESSAGE,
} from "@/lib/organization/enrollment-admission";
import { safeConsole } from "@/lib/safe-console";

import "server-only";

import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { deliverInvitation } from "@/lib/organization/invitation-delivery";
import OrganizationInvitation from "@/emails/organization-invitation";
import type {
  BulkInviteResult,
  BulkInviteResponse,
  OrganizationInvitationsPage,
  OrganizationInvitationWithDetails,
} from "@/types/invitation";
import {
  getInvitationExpirationDetails,
  getInvitationBaseUrl,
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
  const supabase = await createClient();
  const { user } = await getAuthUser();

  if (!user || isOrganizationEnrollmentPaused()) {
    const error = !user ? "Not authenticated" : ENROLLMENT_PAUSED_MESSAGE;
    return {
      total: emails.length,
      successful: 0,
      failed: emails.length,
      results: emails.map((email) => ({
        email,
        success: false,
        error,
      })),
    };
  }

  // Check if user is admin
  const isAdmin = await isOrgAdmin(supabase, organizationId, user.id);
  if (!isAdmin) {
    return {
      total: emails.length,
      successful: 0,
      failed: emails.length,
      results: emails.map((email) => ({
        email,
        success: false,
        error: "Not authorized - admin access required",
      })),
    };
  }

  // Get organization details
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, username")
    .eq("id", organizationId)
    .single();

  if (!org) {
    return {
      total: emails.length,
      successful: 0,
      failed: emails.length,
      results: emails.map((email) => ({
        email,
        success: false,
        error: "Organization not found",
      })),
    };
  }

  // Get inviter profile
  const { data: inviterProfile } = await supabase
    .from("profiles")
    .select("full_name, email")
    .eq("id", user.id)
    .single();

  const inviterName =
    inviterProfile?.full_name || inviterProfile?.email || "An admin";

  // Get existing members
  const { data: existingMembers } = await supabase
    .from("organization_members")
    .select("user_id, profiles(email)")
    .eq("organization_id", organizationId);

  const memberEmails = new Set(
    (existingMembers || [])
      .map((m) => {
        const profiles = m.profiles as
          { email: string } | { email: string }[] | null;
        if (Array.isArray(profiles)) {
          return profiles[0]?.email?.toLowerCase();
        }
        return profiles?.email?.toLowerCase();
      })
      .filter(Boolean),
  );

  // Get pending invitations
  const { data: pendingInvites } = await supabase
    .from("organization_invitations")
    .select("email")
    .eq("organization_id", organizationId)
    .eq("status", "pending");

  const pendingEmails = new Set(
    (pendingInvites || []).map((i) => i.email.toLowerCase()),
  );

  const results: BulkInviteResult[] = [];
  let successful = 0;
  let failed = 0;

  const resolvedInvitationDuration =
    normalizeInvitationDuration(invitationDuration);
  const { expiresAtIso, expiresAtDisplay } = getInvitationExpirationDetails(
    resolvedInvitationDuration,
  );

  for (const email of emails) {
    const normalizedEmail = email.trim().toLowerCase();

    // Check if already a member
    if (memberEmails.has(normalizedEmail)) {
      results.push({
        email: normalizedEmail,
        success: false,
        error: "Already a member of this organization",
      });
      failed++;
      continue;
    }

    // Check if already has pending invite
    if (pendingEmails.has(normalizedEmail)) {
      results.push({
        email: normalizedEmail,
        success: false,
        error: "Already has a pending invitation",
      });
      failed++;
      continue;
    }

    // Create invitation record
    const { data: invitation, error: insertError } = await supabase
      .from("organization_invitations")
      .insert({
        organization_id: organizationId,
        email: normalizedEmail,
        role,
        invited_by: user.id,
        invitation_duration: resolvedInvitationDuration,
        expires_at: expiresAtIso,
      })
      .select("id, token")
      .single();

    if (insertError || !invitation) {
      results.push({
        email: normalizedEmail,
        success: false,
        error: insertError?.message || "Failed to create invitation",
      });
      failed++;
      continue;
    }

    // Build invitation URL
    const baseUrl = getInvitationBaseUrl();
    const inviteUrl = `${baseUrl}/organization/join/invite?token=${invitation.token}`;

    // Send invitation email
    pendingEmails.add(normalizedEmail);
    const emailResult = await deliverInvitation({
      supabase,
      invitationId: invitation.id,
      email: {
        to: normalizedEmail,
        subject: `You're invited to join ${org.name} on Let's Assist`,
        react: OrganizationInvitation({
          organizationName: org.name,
          organizationUsername: org.username,
          inviterName,
          role,
          inviteUrl,
          expiresAt: expiresAtDisplay,
        }),
        type: "transactional",
      },
    });

    if (!emailResult.success) {
      results.push({
        email: normalizedEmail,
        success: false,
        error: emailResult.error,
        invitationId: invitation.id,
      });
      failed++;
      continue;
    }

    results.push({
      email: normalizedEmail,
      success: true,
      invitationId: invitation.id,
    });
    successful++;
    pendingEmails.add(normalizedEmail); // Prevent duplicates in same batch
  }

  return {
    total: emails.length,
    successful,
    failed,
    results,
  };
}

// Get organization invitations
export async function getOrganizationInvitations(
  organizationId: string,
  status: "pending" | "accepted" | "expired" | "cancelled" | "all" = "pending",
  page = 1,
  pageSize = 10,
): Promise<OrganizationInvitationsPage> {
  "use server";
  const supabase = await createClient();
  const { user } = await getAuthUser();

  const safePage = Math.max(1, page);
  const safePageSize = Math.min(Math.max(1, pageSize), 50);

  if (!user) {
    return {
      invitations: [],
      total: 0,
      page: safePage,
      pageSize: safePageSize,
      totalPages: 1,
    };
  }

  const nowIso = new Date().toISOString();
  const rangeFrom = (safePage - 1) * safePageSize;
  const rangeTo = rangeFrom + safePageSize - 1;

  let query = supabase
    .from("organization_invitations")
    .select(
      `
      *,
      inviter:profiles!organization_invitations_invited_by_fkey(full_name, email),
      organization:organizations!organization_invitations_organization_id_fkey(name, username, logo_url)
    `,
      { count: "exact" },
    )
    .eq("organization_id", organizationId);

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
    .range(rangeFrom, rangeTo);

  if (error) {
    safeConsole.error("Error fetching invitations:", error);
    return {
      invitations: [],
      total: 0,
      page: safePage,
      pageSize: safePageSize,
      totalPages: 1,
    };
  }

  const total = count || 0;

  return {
    invitations: (data || []) as OrganizationInvitationWithDetails[],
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
    return { success: false, error: error.message };
  }
  if (!cancelled) {
    return {
      success: false,
      error: "Couldn’t cancel this invitation. Refresh the list.",
    };
  }

  return { success: true };
}

export async function deleteInvitations(params: {
  organizationId: string;
  invitationIds: string[];
}): Promise<{ success: boolean; deleted?: number; error?: string }> {
  "use server";
  const { organizationId, invitationIds } = params;
  if (isOrganizationEnrollmentPaused())
    return { success: false, error: ENROLLMENT_PAUSED_MESSAGE };
  const supabase = await createClient();
  const { user } = await getAuthUser();

  if (!user) {
    return { success: false, error: "Not authenticated" };
  }

  const uniqueIds = Array.from(new Set(invitationIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { success: false, error: "No invitations selected" };
  }

  const admin = await isOrgAdmin(supabase, organizationId, user.id);
  if (!admin) {
    return { success: false, error: "Not authorized" };
  }

  const { error } = await supabase
    .from("organization_invitations")
    .delete()
    .eq("organization_id", organizationId)
    .in("id", uniqueIds);

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, deleted: uniqueIds.length };
}

// Resend an invitation email
export async function resendInvitation(
  invitationId: string,
  invitationDuration?: InvitationDuration,
): Promise<{ success: boolean; error?: string }> {
  "use server";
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
      *,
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
  const org = invitation.organization as { name: string; username: string };

  const resolvedInvitationDuration = normalizeInvitationDuration(
    invitationDuration || invitation.invitation_duration,
  );

  const { expiresAtIso, expiresAtDisplay } = getInvitationExpirationDetails(
    resolvedInvitationDuration,
  );

  // Build invitation URL
  const baseUrl = getInvitationBaseUrl();
  const inviteUrl = `${baseUrl}/organization/join/invite?token=${invitation.token}`;

  // Send email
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
): Promise<OrganizationInvitationWithDetails | null> {
  "use server";
  if (!isInvitationToken(token)) return null;
  const supabase = await createClient({ invitationToken: token });

  const { data, error } = await supabase
    .from("organization_invitations")
    .select(
      `
      *,
      organization:organizations!organization_invitations_organization_id_fkey(name, username, logo_url)
    `,
    )
    .eq("token", token)
    .single();

  if (error || !data) {
    return null;
  }

  return data as OrganizationInvitationWithDetails;
}
