"use server";
import { safeConsole } from "@/lib/safe-console";

import { chunkReportSourceIds } from "@/lib/organization/report/source-pages";
import { certificateHours } from "@/lib/projects/certificate-duration";

import { createClient } from "@/lib/supabase/server";
import { parseISO, differenceInMinutes } from "date-fns";

/** Rows per request when reading certificates; the API caps at 1,000. */
const CERTIFICATE_PAGE_SIZE = 1000;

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

type CertificateRowBase = {
  user_id: string;
  project_title: string;
  event_start: string;
  event_end: string;
  credited_minutes?: number | null;
  issued_at: string;
  is_certified: boolean;
  organization_name: string | null;
};

type CertificateRowWithId = CertificateRowBase & {
  id: string;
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

// Helper function to format hours as "Xh Ym"
function formatHours(hours: number): string {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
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
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return { memberHours: {}, error: "Authentication required" };
    }

    // Check if user is admin or staff of this organization
    const { data: userMembership } = await supabase
      .from("organization_members")
      .select("role")
      .eq("organization_id", organizationId)
      .eq("user_id", user.id)
      .single();

    if (!userMembership) {
      return {
        memberHours: {},
        error: "Only organization members can view hours",
      };
    }

    // Get all organization projects to filter certificates
    const { data: orgProjects } = await supabase
      .from("projects")
      .select("id")
      .eq("organization_id", organizationId);

    if (!orgProjects || orgProjects.length === 0) {
      return { memberHours: {} };
    }

    // A certificate belongs to this organization through its project_id, the
    // same link the Reports tab uses. Titles are a snapshot: another
    // organization can reuse one, and a rename leaves the old one behind.
    const certificates: CertificateRowBase[] = [];
    for (const projectIds of chunkReportSourceIds(
      orgProjects.map((project) => project.id),
    )) {
      // The API returns at most 1,000 rows per request. A large organization passes that
      // after a handful of large events, so read every page.
      for (let offset = 0; ; offset += CERTIFICATE_PAGE_SIZE) {
        let query = supabase
          .from("certificates")
          .select(
            `
          user_id,
          project_title,
          event_start,
          event_end,
          credited_minutes,
          issued_at,
          is_certified,
          organization_name
        `,
          )
          .in("project_id", projectIds);

        // Add date range filtering if provided
        if (dateRange) {
          query = query
            .gte("issued_at", dateRange.from.toISOString())
            .lt("issued_at", dateRange.to.toISOString());
        }

        const { data, error: certsError } = (await query
          .order("id")
          .range(offset, offset + CERTIFICATE_PAGE_SIZE - 1)) as {
          data: CertificateRowBase[] | null;
          error: unknown;
        };

        if (certsError) {
          safeConsole.error("Error fetching certificates:", certsError);
          return { memberHours: {}, error: "Failed to fetch volunteer hours" };
        }
        if (data) certificates.push(...data);
        if (!data || data.length < CERTIFICATE_PAGE_SIZE) break;
      }
    }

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
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return { events: [], totalHours: 0, error: "Authentication required" };
    }

    // Check if user can view this member's details
    const { data: userMembership } = await supabase
      .from("organization_members")
      .select("role")
      .eq("organization_id", organizationId)
      .eq("user_id", user.id)
      .single();

    const isAdminOrStaff =
      userMembership?.role === "admin" || userMembership?.role === "staff";
    const isViewingSelf = user.id === memberId;

    if (!isAdminOrStaff && !isViewingSelf) {
      return { events: [], totalHours: 0, error: "Permission denied" };
    }

    // Get organization projects
    const { data: orgProjects } = await supabase
      .from("projects")
      .select("id")
      .eq("organization_id", organizationId);

    if (!orgProjects || orgProjects.length === 0) {
      return { events: [], totalHours: 0 };
    }

    // Get member's certificates for organization projects, matched by
    // project_id for the reason given in getMemberVolunteerHours.
    const certificates: CertificateRowWithId[] = [];
    const projectIdChunks = chunkReportSourceIds(
      orgProjects.map((project) => project.id),
    );
    for (const projectIds of projectIdChunks) {
      for (let offset = 0; ; offset += CERTIFICATE_PAGE_SIZE) {
        let query = supabase
          .from("certificates")
          .select(
            `
            id,
            project_title,
            event_start,
            event_end,
            credited_minutes,
            issued_at,
            is_certified,
            organization_name
          `,
          )
          .eq("user_id", memberId)
          .in("project_id", projectIds)
          .order("issued_at", { ascending: false })
          .order("id");

        // Add date range filtering if provided
        if (dateRange) {
          query = query
            .gte("issued_at", dateRange.from.toISOString())
            .lt("issued_at", dateRange.to.toISOString());
        }

        const { data, error: certsError } = (await query.range(
          offset,
          offset + CERTIFICATE_PAGE_SIZE - 1,
        )) as {
          data: CertificateRowWithId[] | null;
          error: unknown;
        };

        if (certsError) {
          safeConsole.error("Error fetching member certificates:", certsError);
          return {
            events: [],
            totalHours: 0,
            error: "Failed to fetch event details",
          };
        }
        if (data) certificates.push(...data);
        if (!data || data.length < CERTIFICATE_PAGE_SIZE) break;
      }
    }
    // Each request is newest first; several requests need one merged order.
    if (projectIdChunks.length > 1)
      certificates.sort(
        (a, b) => Date.parse(b.issued_at) - Date.parse(a.issued_at),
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
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return { error: "Authentication required" };
    }

    const { data: userMembership } = await supabase
      .from("organization_members")
      .select("role")
      .eq("organization_id", organizationId)
      .eq("user_id", user.id)
      .single();

    if (userMembership?.role !== "admin") {
      return { error: "Admin access required" };
    }

    // Get all organization members with profiles
    const { data: members, error: membersError } = await supabase
      .from("organization_members")
      .select(
        `
        id,
        role,
        joined_at,
        user_id,
        profiles (
          id,
          username,
          full_name
        )
      `,
      )
      .eq("organization_id", organizationId)
      .order("role", { ascending: false });

    if (membersError) {
      return { error: "Failed to fetch members" };
    }

    // Get member hours
    const { memberHours } = await getMemberVolunteerHours(
      organizationId,
      dateRange,
    );

    // Format export data
    const exportData: MemberHoursExport[] = (members || []).map((member) => {
      const hours = memberHours[member.user_id] || {
        totalHours: 0,
        eventCount: 0,
      };
      const profile = Array.isArray(member.profiles)
        ? member.profiles[0]
        : member.profiles;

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
        `"${row.memberName}"`,
        row.username,
        row.role,
        row.totalHours,
        row.eventCount.toString(),
        row.lastActivity,
        row.joinedDate,
      ].join(",");
      csvRows.push(csvRow);
    });

    const csvData = csvRows.join("\n");
    return { csvData };
  } catch (error) {
    safeConsole.error("Error in exportMemberHours:", error);
    return { error: "Failed to export member hours" };
  }
}
