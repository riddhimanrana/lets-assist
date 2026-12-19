import type { Project } from "@/types";
import type { SignupStatus } from "@/types/common";
import type { WaiverPreviewSignature } from "@/components/projects/WaiverPreviewDialog";
import { buildScheduleReadIndex } from "@/lib/projects/schedule-read-index";
import {
  formatShiftRange,
  projectShiftSchedule,
} from "@/lib/projects/project-shifts";

export type SignupProject = Pick<
  Project,
  | "id"
  | "title"
  | "status"
  | "schedule"
  | "event_type"
  | "project_timezone"
  | "verification_method"
  | "waiver_required"
  | "enable_volunteer_comments"
  | "signup_form_schema"
  | "pause_signups"
>;

export type OrganizerSignup = {
  id: string;
  created_at: string;
  status: SignupStatus;
  user_id: string | null;
  anonymous_id: string | null; // FK to anonymous_signups
  schedule_id: string;
  volunteer_comment?: string | null;
  response_data?: Record<string, unknown> | null;
  waiver_signature?: WaiverPreviewSignature | WaiverPreviewSignature[];
  profile?: {
    // Data from profiles table (if user_id exists)
    full_name: string;
    username: string;
    email: string;
    phone?: string;
  };
  anonymous_signup?: {
    // Data from anonymous_signups table (if anonymous_id exists)
    id: string;
    name: string;
    email: string;
    phone_number?: string | null;
    confirmed_at?: string | null;
  };
};

export type RosterFilters = {
  query: string;
  shift: string;
  status: "all" | "active" | "missing" | SignupStatus;
  sort: "asc" | "desc";
};
export const initialRosterFilters: RosterFilters = {
  query: "",
  shift: "",
  status: "all",
  sort: "asc",
};
export const rosterPageSize = 40;

const statusRank: Record<SignupStatus, number> = {
  pending: 0,
  approved: 1,
  attended: 2,
  rejected: 3,
  cancelled: 4,
};

export function getVolunteerName(signup: OrganizerSignup) {
  return (
    (signup.user_id
      ? signup.profile?.full_name
      : signup.anonymous_signup?.name
    )?.trim() || "Volunteer"
  );
}

function normalize(text: string) {
  return text.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

type RosterGroup = {
  id: string;
  label: string;
  startsAt: number;
  rows: OrganizerSignup[];
};

/** Keep stored schedule ids intact. Only group aliases when they resolve to one shift. */
export function groupRoster(
  project: SignupProject,
  signups: readonly OrganizerSignup[],
) {
  const { windows, timezone } = projectShiftSchedule(project);
  const aliases = windows.size ? buildScheduleReadIndex(project) : null;
  const groups = new Map<string, RosterGroup>();
  for (const row of signups) {
    const canonical = aliases?.get(row.schedule_id);
    const shift = canonical ? windows.get(canonical) : undefined;
    const id = shift ? "shift:" + canonical : "unknown:" + row.schedule_id;
    let group = groups.get(id);
    if (!group) {
      const label = shift
        ? [shift.name, formatShiftRange(shift.start, shift.end, timezone)]
            .filter(Boolean)
            .join(" · ")
        : "Check shift · " + (row.schedule_id || "Unknown");
      group = {
        id,
        label,
        startsAt: shift?.start.getTime() ?? Number.MAX_SAFE_INTEGER,
        rows: [],
      };
      groups.set(id, group);
    }
    group.rows.push(row);
  }
  return [...groups.values()].sort(
    (a, b) => a.startsAt - b.startsAt || a.label.localeCompare(b.label, "en"),
  );
}

function matchesStatus(row: OrganizerSignup, status: RosterFilters["status"]) {
  switch (status) {
    case "all":
      return true;
    case "active":
      return row.status === "approved" || row.status === "attended";
    case "missing":
      return (
        !["cancelled", "rejected"].includes(row.status) &&
        !(Array.isArray(row.waiver_signature)
          ? row.waiver_signature[0]
          : row.waiver_signature)
      );
    default:
      return row.status === status;
  }
}

export function filterRoster(
  groups: readonly RosterGroup[],
  filters: RosterFilters,
) {
  const query = normalize(filters.query.replace(/^@/, ""));
  const direction = filters.sort === "asc" ? 1 : -1;
  const matched: OrganizerSignup[] = [];
  const ordered: RosterGroup[] = [];
  for (const group of groups) {
    if (filters.shift && filters.shift !== group.id) continue;
    const rows = group.rows
      .filter((row) => {
        if (!matchesStatus(row, filters.status)) return false;
        if (!query) return true;
        const fields = row.user_id
          ? [row.profile?.full_name, row.profile?.username, row.profile?.email]
          : [row.anonymous_signup?.name, row.anonymous_signup?.email];
        return fields.some(
          (field) => field && normalize(field).includes(query),
        );
      })
      .sort(
        (a, b) =>
          (statusRank[a.status] - statusRank[b.status]) * direction ||
          b.created_at.localeCompare(a.created_at) ||
          a.id.localeCompare(b.id),
      );
    if (rows.length) {
      ordered.push({ ...group, rows });
      matched.push(...rows);
    }
  }
  return { groups: ordered, matched };
}

export function rosterPage(groups: readonly RosterGroup[], page: number) {
  let skip = page * rosterPageSize;
  let remaining = rosterPageSize;
  const visible = [];
  for (const group of groups) {
    if (!remaining) break;
    if (skip >= group.rows.length) {
      skip -= group.rows.length;
      continue;
    }
    const rows = group.rows.slice(skip, skip + remaining);
    visible.push({ ...group, rows, total: group.rows.length });
    remaining -= rows.length;
    skip = 0;
  }
  return visible;
}
