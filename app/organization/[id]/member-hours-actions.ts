"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { differenceInMinutes, parseISO } from "date-fns";
import {
  chunkReportSourceIds,
  createReportSourceBudget,
  readReportSourcePages,
  REPORT_SOURCE_MAX_PROJECTS,
  REPORT_SOURCE_MAX_RECORDS,
  type ReportSourcePage,
} from "@/lib/organization/report/source-pages";
import { escapeCsvCell } from "@/lib/organization/report-output-safety";
import { certificateHours } from "@/lib/projects/certificate-duration";
import { safeConsole } from "@/lib/safe-console";
import { createClient } from "@/lib/supabase/server";

import type { MemberEventDetail } from "./member-details-export";
import { getRosterViewer, readRosterRows } from "./member-roster-read";
import {
  formatHours,
  getMemberName,
  getMemberProfile,
  type MemberHoursSummary,
  type OrganizationMember,
} from "./members-shared";

type Period = { from: Date; to: Date };
type MemberHours = MemberHoursSummary & { userId: string };
type Certificate = {
  id: string;
  user_id: string | null;
  event_start: string;
  event_end: string;
  credited_minutes?: number | null;
  issued_at: string;
};
type EventCertificate = Certificate & {
  project_title: string;
  is_certified: boolean;
  organization_name: string | null;
};

function hoursFor(cert: Certificate) {
  return certificateHours(cert, () => {
    const minutes = differenceInMinutes(
      parseISO(cert.event_end),
      parseISO(cert.event_start),
    );
    // Preserve the historical fallback for certificates without credited minutes.
    return Math.round(minutes / 6) / 10;
  });
}

// The API caps unpaged reads, including project IDs. A failed or incomplete
// page must never be presented as a zero-hour period or a partial export.
async function* readCertificates<Row extends Certificate>(
  client: SupabaseClient,
  organizationId: string,
  dateRange: Period | undefined,
  fields: string,
  memberId?: string,
) {
  const projects = await readReportSourcePages<{ id: string }>(
    (after, limit) => {
      let query = client
        .from("projects")
        .select("id", after === null ? { count: "exact" } : undefined)
        .eq("organization_id", organizationId)
        .order("id")
        .limit(limit);
      if (after !== null) query = query.gt("id", after);
      return query;
    },
    createReportSourceBudget(REPORT_SOURCE_MAX_PROJECTS),
  );

  // Projects are identified by id, never by their possibly renamed or shared title.
  const budget = createReportSourceBudget(REPORT_SOURCE_MAX_RECORDS);
  for (const projectIds of chunkReportSourceIds(projects.map((p) => p.id))) {
    const rows = await readReportSourcePages<Row>((after, limit) => {
      let query = client
        .from("certificates")
        .select(fields, after === null ? { count: "exact" } : undefined)
        .in("project_id", projectIds)
        .order("id")
        .limit(limit);
      if (memberId !== undefined) query = query.eq("user_id", memberId);
      if (after !== null) query = query.gt("id", after);
      if (dateRange) {
        query = query
          .gte("issued_at", dateRange.from.toISOString())
          .lt("issued_at", dateRange.to.toISOString());
      }
      return query as unknown as PromiseLike<ReportSourcePage<Row>>;
    }, budget);
    yield rows;
  }
}

const HOUR_FIELDS =
  "id,user_id,event_start,event_end,credited_minutes,issued_at";

async function loadHours(
  client: SupabaseClient,
  organizationId: string,
  dateRange?: Period,
) {
  const memberHours: Record<string, MemberHours> = {};
  for await (const rows of readCertificates<Certificate>(
    client,
    organizationId,
    dateRange,
    HOUR_FIELDS,
  )) {
    for (const cert of rows) {
      if (!cert.user_id) continue;
      const totals = (memberHours[cert.user_id] ??= {
        userId: cert.user_id,
        totalHours: 0,
        eventCount: 0,
        lastEventDate: undefined,
      });
      totals.totalHours += hoursFor(cert);
      totals.eventCount++;
      if (
        !totals.lastEventDate ||
        Date.parse(cert.issued_at) > Date.parse(totals.lastEventDate)
      ) {
        totals.lastEventDate = cert.issued_at;
      }
    }
  }
  return memberHours;
}

export async function getMemberVolunteerHours(
  organizationId: string,
  dateRange?: Period,
): Promise<{ memberHours: Record<string, MemberHours>; error?: string }> {
  try {
    const client = await createClient();
    const viewer = await getRosterViewer(client, organizationId);
    if (!viewer) return { memberHours: {}, error: "Authentication required" };
    if (viewer.role !== "admin" && viewer.role !== "staff") {
      return {
        memberHours: {},
        error: "Active organization staff access is required.",
      };
    }
    return { memberHours: await loadHours(client, organizationId, dateRange) };
  } catch (error) {
    safeConsole.error("Error in getMemberVolunteerHours:", error);
    return { memberHours: {}, error: "Failed to fetch volunteer hours" };
  }
}

export async function getMemberEventDetails(
  organizationId: string,
  memberId: string,
  dateRange?: Period,
): Promise<{
  events: MemberEventDetail[];
  totalHours: number;
  error?: string;
}> {
  try {
    const client = await createClient();
    const viewer = await getRosterViewer(client, organizationId);
    if (!viewer)
      return { events: [], totalHours: 0, error: "Authentication required" };
    if (
      typeof memberId !== "string" ||
      !memberId ||
      (viewer.userId !== memberId &&
        viewer.role !== "admin" &&
        viewer.role !== "staff")
    ) {
      return { events: [], totalHours: 0, error: "Permission denied" };
    }

    const events: MemberEventDetail[] = [];
    let totalHours = 0;
    for await (const rows of readCertificates<EventCertificate>(
      client,
      organizationId,
      dateRange,
      HOUR_FIELDS + ",project_title,is_certified,organization_name",
      memberId,
    )) {
      for (const cert of rows) {
        const hours = hoursFor(cert);
        totalHours += hours;
        events.push({
          id: cert.id,
          projectTitle: cert.project_title,
          eventDate: cert.issued_at,
          hours,
          isCertified: cert.is_certified,
          organizationName: cert.organization_name || "",
        });
      }
    }
    events.sort((a, b) => Date.parse(b.eventDate) - Date.parse(a.eventDate));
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
  dateRange?: Period,
): Promise<{ csvData?: string; error?: string }> {
  try {
    const client = await createClient();
    const viewer = await getRosterViewer(client, organizationId);
    if (!viewer) return { error: "Authentication required" };
    if (viewer.role !== "admin") return { error: "Admin access required" };

    const [members, memberHours] = await Promise.all([
      readRosterRows<OrganizationMember>(
        client,
        organizationId,
        "members",
        "id,role,joined_at,user_id,profiles(id,username,full_name)",
      ),
      loadHours(client, organizationId, dateRange),
    ]);
    const csvRows = [
      "Member Name,Username,Role,Total Hours,Events,Last Activity,Joined Date",
    ];
    for (const member of members) {
      const profile = getMemberProfile(member);
      const hours = memberHours[member.user_id];
      csvRows.push(
        [
          getMemberName(member),
          profile?.username || "",
          member.role,
          formatHours(hours?.totalHours ?? 0),
          hours?.eventCount ?? 0,
          hours?.lastEventDate
            ? new Date(hours.lastEventDate).toLocaleDateString()
            : "None",
          new Date(member.joined_at).toLocaleDateString(),
        ]
          .map(escapeCsvCell)
          .join(","),
      );
    }
    return { csvData: csvRows.join("\n") };
  } catch (error) {
    safeConsole.error("Error in exportMemberHours:", error);
    return { error: "Failed to export member hours" };
  }
}
