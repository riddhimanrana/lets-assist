"use server";

import "server-only";

import { getActiveOrganizationMembershipRole } from "@/lib/organization/active-membership";
import {
  createReportSourceBudget,
  readReportSourcePages,
  REPORT_SOURCE_PAGE_SIZE,
  ReportSourceError,
} from "@/lib/organization/report/source-pages";
import { escapeCsvCell } from "@/lib/organization/report-output-safety";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { createClient } from "@/lib/supabase/server";
import { MAX_DIRECTORY_ROWS } from "../../members-shared";

type DirectoryRow = {
  id: string;
  role: string;
  joined_at: string;
  status: string;
  last_activity_at: string | null;
  can_verify_hours: boolean;
  profiles: {
    id: string;
    full_name: string;
    username: string | null;
    email: string;
    avatar_url: string | null;
  } | null;
};

type Scope = "directory" | "active" | "all";
class DirectoryAccessError extends Error {}

async function readDirectory(organizationId: string, scope: Scope) {
  const supabase = await createClient();
  const user = await verifiedActionUser();
  if (!user)
    throw new DirectoryAccessError("Sign in to view the member directory.");
  async function checkRole(userId: string) {
    const role = await getActiveOrganizationMembershipRole(
      supabase,
      organizationId,
      userId,
    );
    if (scope !== "directory" && role !== "admin")
      throw new DirectoryAccessError(
        "Active admin access is required to export the member list.",
      );
    if (role !== "staff" && role !== "admin")
      throw new DirectoryAccessError("Active staff access required.");
  }
  await checkRole(user.id);

  // Preserve profile visibility policies. A failed page must never masquerade
  // as a complete directory with no contact or activity information.
  const members = await readReportSourcePages<DirectoryRow>((after, limit) => {
    const query = supabase
      .from("organization_members")
      .select(
        "id, role, joined_at, status, last_activity_at, can_verify_hours, profiles(id, username, full_name, avatar_url, email)",
        after ? {} : { count: "exact" },
      )
      .eq("organization_id", organizationId)
      .eq("is_visible", true)
      .in("status", scope === "active" ? ["active"] : ["active", "inactive"]);
    if (after) query.gt("id", after);
    return query
      .order("id")
      .limit(limit)
      .overrideTypes<DirectoryRow[], { merge: false }>();
  }, createReportSourceBudget(MAX_DIRECTORY_ROWS));

  if (scope !== "directory" || members.length >= REPORT_SOURCE_PAGE_SIZE)
    await checkRole(user.id);
  return members;
}

export async function getOrganizationMembers(organizationId: string) {
  const members = await readDirectory(organizationId, "directory");
  return members
    .sort((a, b) => b.role.localeCompare(a.role))
    .map((member) => ({
      id: member.id,
      userId: member.profiles?.id,
      name: member.profiles?.full_name,
      email: member.profiles?.email,
      avatar: member.profiles?.avatar_url,
      role: member.role,
      status: member.status,
      joinedAt: member.joined_at,
      lastActivityAt: member.last_activity_at,
      canVerifyHours: member.can_verify_hours,
    }));
}

export async function exportOrganizationMembers(
  organizationId: string,
  includeInactive = false,
) {
  if (typeof includeInactive !== "boolean")
    return { error: "Choose which members to include." };
  try {
    const members = await readDirectory(
      organizationId,
      includeInactive ? "all" : "active",
    );
    if (!members.length)
      return { error: "No visible members match this export." };
    const lines = ["id,user_id,role,username,full_name,email,joined_at,status"];
    for (const member of members) {
      const profile = member.profiles;
      lines.push(
        [
          member.id,
          profile?.id,
          member.role,
          profile?.username,
          profile?.full_name,
          profile?.email,
          member.joined_at ? new Date(member.joined_at).toISOString() : null,
          member.status,
        ]
          .map(escapeCsvCell)
          .join(","),
      );
    }
    return { csv: lines.join("\r\n"), count: members.length };
  } catch (error) {
    if (error instanceof DirectoryAccessError) return { error: error.message };
    if (error instanceof ReportSourceError && error.reason === "too_large")
      return {
        error:
          "This directory is too large for a single export. Contact support for help.",
      };
    return { error: "Couldn’t read the full member list. Try again." };
  }
}
