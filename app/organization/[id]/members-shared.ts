import { addDays, startOfDay } from "date-fns";
import type { DateRange } from "@daypicker/react";

export type MemberProfile = {
  id?: string;
  full_name?: string | null;
  username?: string | null;
  email?: string | null;
  phone?: string | null;
  avatar_url?: string | null;
};

export type OrganizationMember = {
  id: string;
  user_id: string;
  role: "admin" | "staff" | "member";
  joined_at: string;
  profiles?: MemberProfile | MemberProfile[] | null;
};

export type MemberHoursSummary = {
  totalHours: number;
  eventCount: number;
  lastEventDate?: string;
};

export type MemberHoursMap = Record<string, MemberHoursSummary>;

/** Staff-only directory fields, keyed by membership id. */
export type MemberDirectoryEntry = {
  email: string | null;
  status: string | null;
  lastActivityAt: string | null;
};

export type MemberDirectoryMap = Record<string, MemberDirectoryEntry>;

export type MemberRoleFilter = "all" | OrganizationMember["role"];
export type MemberStatusFilter = "all" | "active" | "inactive";

export type MemberHoursPeriod = DateRange | undefined;

export const MEMBER_ROLE_LABELS: Record<OrganizationMember["role"], string> = {
  admin: "Admin",
  staff: "Staff",
  member: "Member",
};

/**
 * Roles the viewer may assign to this member. Admins can assign any role;
 * staff can only promote a regular member to staff. Nobody edits themselves.
 */
export function assignableMemberRoles({
  viewerRole,
  currentUserId,
  member,
}: {
  viewerRole: string | null;
  currentUserId: string | undefined;
  member: Pick<OrganizationMember, "user_id" | "role">;
}): OrganizationMember["role"][] {
  if (!currentUserId || member.user_id === currentUserId) return [];
  if (viewerRole === "admin") return ["admin", "staff", "member"];
  if (viewerRole === "staff" && member.role === "member") {
    return ["staff", "member"];
  }
  return [];
}

export const getMemberProfile = (
  member: Pick<OrganizationMember, "profiles">,
): MemberProfile | null =>
  Array.isArray(member.profiles)
    ? (member.profiles[0] ?? null)
    : (member.profiles ?? null);

export function getMemberName(member: Pick<OrganizationMember, "profiles">) {
  const profile = getMemberProfile(member);
  return profile?.full_name || profile?.username || "Private member";
}

/** Calendar days include both endpoints. The server expects an exclusive upper bound. */
export function memberHoursWindow(range: MemberHoursPeriod) {
  if (!range?.from) return undefined;
  return {
    from: startOfDay(range.from),
    to: addDays(startOfDay(range.to ?? range.from), 1),
  };
}

const searchable = (value: string) =>
  value
    .trim()
    .replace(/\s+/gu, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");

export function filterMembers(
  members: OrganizationMember[],
  search: string,
  role: MemberRoleFilter,
  status: MemberStatusFilter,
  directory: MemberDirectoryMap,
) {
  const query = searchable(search);
  return members.filter((member) => {
    if (role !== "all" && role !== member.role) return false;
    const entry = directory[member.id];
    if (status !== "all" && status !== entry?.status) return false;
    if (!query) return true;
    const profile = getMemberProfile(member);
    return (
      (profile?.full_name && searchable(profile.full_name).includes(query)) ||
      (profile?.username &&
        searchable(`@${profile.username}`).includes(query)) ||
      (entry?.email && searchable(entry.email).includes(query))
    );
  });
}

/** Formats decimal hours as "Xh Ym". */
export function formatHours(hours: number): string {
  const minutes = Math.round(hours * 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}
