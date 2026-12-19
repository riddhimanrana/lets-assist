"use server";
import { safeConsole } from "@/lib/safe-console";

import {
  chunkReportSourceIds,
  createReportSourceBudget,
  readReportSourcePages,
  REPORT_SOURCE_MAX_PROJECTS,
  REPORT_SOURCE_MAX_RECORDS,
} from "@/lib/organization/report/source-pages";
import { getActiveOrganizationMembershipRole } from "@/lib/organization/active-membership";
import { escapeCsvCell } from "@/lib/organization/report-output-safety";
import {
  formatHours,
  getMemberProfile,
  MAX_DIRECTORY_ROWS,
  type OrganizationMember,
} from "./members-shared";
import { certificateHours } from "@/lib/projects/certificate-duration";

import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { createClient } from "@/lib/supabase/server";
import { parseISO, differenceInMinutes } from "date-fns";

interface MemberHours {
  userId: string;
  totalHours: number;
  eventCount: number;
  lastEventDate?: string;
}

interface MemberEventDetail {
  id: string;
  projectTitle: string;
  eventDate: string;
  hours: number;
  isCertified: boolean;
  organizationName: string;
}

interface MemberHoursExport {
  memberName: string;
  username: string;
  role: string;
  totalHours: string;
  eventCount: number;
  lastActivity: string;
  joinedDate: string;
}

type CertificateRow = {
  id: string;
  user_id: string;
  project_title: string;
  event_start: string;
  event_end: string;
  credited_minutes?: number | null;
  issued_at: string;
  is_certified: boolean;
  organization_name: string | null;
};

// Helper function to calculate hours from event start/end times
function calculateHours(startTime: string, endTime: string): number {
  try {
    const start = parseISO(startTime);
    const end = parseISO(endTime);
    const minutes = differenceInMinutes(end, start);
    return Math.round((minutes / 60) * 10) / 10; // Round to 1 decimal place
  } catch (e) {
    safeConsole.error("Error calculating hours:", e);
    return 0;
  }
}

/** Restrict both totals and detail to the same complete project-id set. */
async function readCertificates(
  client: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  period?: { from: Date; to: Date },
  memberId?: string,
) {
  const projects = await readReportSourcePages<{ id: string }>(
    (after, limit) => {
      const query = client
        .from("projects")
        .select("id", after ? {} : { count: "exact" })
        .eq("organization_id", organizationId);
      if (after) query.gt("id", after);
      return query.order("id").limit(limit);
    },
    createReportSourceBudget(REPORT_SOURCE_MAX_PROJECTS),
  );

  const budget = createReportSourceBudget(REPORT_SOURCE_MAX_RECORDS);
  const certificates: CertificateRow[] = [];
  for (const ids of chunkReportSourceIds(projects.map(({ id }) => id))) {
    const rows = await readReportSourcePages<CertificateRow>((after, limit) => {
      const query = client
        .from("certificates")
        .select(
          "id, user_id, project_title, event_start, event_end, credited_minutes, issued_at, is_certified, organization_name",
          after ? {} : { count: "exact" },
        )
        .in("project_id", ids);
      if (memberId !== undefined) query.eq("user_id", memberId);
      if (period) {
        query
          .gte("issued_at", period.from.toISOString())
          .lt("issued_at", period.to.toISOString());
      }
      if (after) query.gt("id", after);
      return query.order("id").limit(limit);
    }, budget);
    certificates.push(...rows);
  }
  return certificates;
}

export async function getMemberVolunteerHours(
  organizationId: string,
  dateRange?: { from: Date; to: Date },
): Promise<{
  memberHours: Record<string, MemberHours>;
  error?: string;
}> {
  const supabase = await createClient();

  try {
    // Verify user permissions
    const user = await verifiedActionUser();
    if (!user) {
      return { memberHours: {}, error: "Authentication required" };
    }

    const role = await getActiveOrganizationMembershipRole(
      supabase,
      organizationId,
      user.id,
    );
    if (role !== "admin" && role !== "staff") {
      return { memberHours: {}, error: "Active staff access required" };
    }

    const certificates = await readCertificates(
      supabase,
      organizationId,
      dateRange,
    );
    // Calculate hours per member
    const memberHours: Record<string, MemberHours> = {};

    certificates.forEach((cert) => {
      if (!memberHours[cert.user_id]) {
        memberHours[cert.user_id] = {
          userId: cert.user_id,
          totalHours: 0,
          eventCount: 0,
          lastEventDate: undefined,
        };
      }

      const hours = certificateHours(cert, () =>
        calculateHours(cert.event_start, cert.event_end),
      );
      memberHours[cert.user_id].totalHours += hours;
      memberHours[cert.user_id].eventCount += 1;

      // Update last event date
      const eventDate = cert.issued_at;
      if (
        !memberHours[cert.user_id].lastEventDate ||
        eventDate > memberHours[cert.user_id].lastEventDate!
      ) {
        memberHours[cert.user_id].lastEventDate = eventDate;
      }
    });

    return { memberHours };
  } catch (error) {
    safeConsole.error("Error in getMemberVolunteerHours:", error);
    return { memberHours: {}, error: "Failed to fetch volunteer hours" };
  }
}

export async function getMemberEventDetails(
  organizationId: string,
  memberId: string,
  dateRange?: { from: Date; to: Date },
): Promise<{
  events: MemberEventDetail[];
  totalHours: number;
  error?: string;
}> {
  const supabase = await createClient();

  try {
    // Verify user permissions
    const user = await verifiedActionUser();
    if (!user) {
      return { events: [], totalHours: 0, error: "Authentication required" };
    }

    if (!memberId || typeof memberId !== "string") {
      return { events: [], totalHours: 0, error: "A member is required" };
    }
    // Volunteers retain access to their own certificates. Viewing another
    // person's history requires a current role in this organization.
    if (user.id !== memberId) {
      const role = await getActiveOrganizationMembershipRole(
        supabase,
        organizationId,
        user.id,
      );
      if (role !== "admin" && role !== "staff") {
        return { events: [], totalHours: 0, error: "Permission denied" };
      }
    }

    const certificates = await readCertificates(
      supabase,
      organizationId,
      dateRange,
      memberId,
    );
    certificates.sort(
      (a, b) =>
        Date.parse(b.issued_at) - Date.parse(a.issued_at) ||
        a.id.localeCompare(b.id),
    );

    let totalHours = 0;
    const events: MemberEventDetail[] = [];

    certificates.forEach((cert) => {
      const hours = certificateHours(cert, () =>
        calculateHours(cert.event_start, cert.event_end),
      );
      totalHours += hours;

      events.push({
        id: cert.id,
        projectTitle: cert.project_title,
        eventDate: cert.issued_at,
        hours: hours,
        isCertified: cert.is_certified,
        organizationName: cert.organization_name || "",
      });
    });

    return { events, totalHours };
  } catch (error) {
    safeConsole.error("Error in getMemberEventDetails:", error);
    return {
      events: [],
      totalHours: 0,
      error: "Failed to fetch event details",
    };
  }
}

export async function exportMemberHours(
  organizationId: string,
  dateRange?: { from: Date; to: Date },
): Promise<{
  csvData?: string;
  error?: string;
}> {
  const supabase = await createClient();

  try {
    // Verify user is admin
    const user = await verifiedActionUser();
    if (!user) {
      return { error: "Authentication required" };
    }

    const role = await getActiveOrganizationMembershipRole(
      supabase,
      organizationId,
      user.id,
    );
    if (role !== "admin") return { error: "Admin access required" };

    const members = await readReportSourcePages<OrganizationMember>(
      (after, limit) => {
        const query = supabase
          .from("organization_members")
          .select(
            "id, role, joined_at, user_id, profiles(id, username, full_name)",
            after ? {} : { count: "exact" },
          )
          .eq("organization_id", organizationId);
        if (after) query.gt("id", after);
        return query.order("id").limit(limit);
      },
      createReportSourceBudget(MAX_DIRECTORY_ROWS),
    );

    const { memberHours, error } = await getMemberVolunteerHours(
      organizationId,
      dateRange,
    );
    if (error) return { error };
    members.sort((a, b) => b.role.localeCompare(a.role));

    // Format export data
    const exportData: MemberHoursExport[] = members.map((member) => {
      const hours = memberHours[member.user_id] || {
        totalHours: 0,
        eventCount: 0,
      };
      const profile = getMemberProfile(member);

      return {
        memberName: profile?.full_name || "Unknown",
        username: profile?.username || "",
        role: member.role,
        totalHours: formatHours(hours.totalHours),
        eventCount: hours.eventCount,
        lastActivity: hours.lastEventDate
          ? new Date(hours.lastEventDate).toLocaleDateString()
          : "None",
        joinedDate: new Date(member.joined_at).toLocaleDateString(),
      };
    });

    // Generate CSV
    const headers = [
      "Member Name",
      "Username",
      "Role",
      "Total Hours",
      "Events",
      "Last Activity",
      "Joined Date",
    ];
    const csvRows = [headers.join(",")];

    exportData.forEach((row) => {
      const csvRow = [
        row.memberName,
        row.username,
        row.role,
        row.totalHours,
        row.eventCount.toString(),
        row.lastActivity,
        row.joinedDate,
      ]
        .map(escapeCsvCell)
        .join(",");
      csvRows.push(csvRow);
    });

    const csvData = csvRows.join("\n");
    return { csvData };
  } catch (error) {
    safeConsole.error("Error in exportMemberHours:", error);
    return { error: "Failed to export member hours" };
  }
}
