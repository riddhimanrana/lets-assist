"use server";

import "server-only";
import { safeConsole } from "@/lib/safe-console";
import { escapeCsvCell } from "@/lib/organization/report-output-safety";
import { createClient } from "@/lib/supabase/server";

import { getRosterViewer, readRosterRows } from "../../member-roster-read";
import {
  getMemberProfile,
  type OrganizationMember,
} from "../../members-shared";

type DirectoryRow = OrganizationMember & {
  status: string;
  last_activity_at: string | null;
  can_verify_hours: boolean;
};

export async function getOrganizationMembers(organizationId: string) {
  const supabase = await createClient();
  const viewer = await getRosterViewer(supabase, organizationId);
  if (viewer?.role !== "admin" && viewer?.role !== "staff") {
    throw new Error("Active organization staff access is required.");
  }

  try {
    const members = await readRosterRows<DirectoryRow>(
      supabase,
      organizationId,
      "directory",
      "id, user_id, role, joined_at, status, last_activity_at, can_verify_hours, profiles(id, full_name, avatar_url, email)",
    );
    return members.map((member) => {
      const profile = getMemberProfile(member);
      return {
        id: member.id,
        userId: profile?.id,
        name: profile?.full_name,
        email: profile?.email,
        avatar: profile?.avatar_url,
        role: member.role,
        status: member.status,
        joinedAt: member.joined_at,
        lastActivityAt: member.last_activity_at,
        canVerifyHours: member.can_verify_hours,
      };
    });
  } catch (error) {
    safeConsole.error("Error fetching organization members:", error);
    throw new Error("Could not load the member directory.");
  }
}

export async function exportOrganizationMembers(organizationId: string) {
  try {
    const supabase = await createClient();
    const viewer = await getRosterViewer(supabase, organizationId);
    if (viewer?.role !== "admin")
      return { error: "Active admin access is required." };

    const members = await readRosterRows<OrganizationMember>(
      supabase,
      organizationId,
      "members",
      "id, user_id, role, joined_at, profiles(id, username, full_name, email)",
    );
    if (!members.length) return { error: "No members to export." };

    const rows = members.map((member) => {
      const profile = getMemberProfile(member);
      return [
        member.id,
        profile?.id ?? "",
        member.role,
        profile?.username || "N/A",
        profile?.full_name || "N/A",
        profile?.email || "N/A",
        new Date(member.joined_at).toISOString(),
      ]
        .map(escapeCsvCell)
        .join(",");
    });
    return {
      csv: ["id,user_id,role,username,full_name,email,joined_at", ...rows].join(
        "\n",
      ),
    };
  } catch (error) {
    safeConsole.error("Error exporting members:", error);
    return { error: "Could not load the full member list. Try again." };
  }
}
