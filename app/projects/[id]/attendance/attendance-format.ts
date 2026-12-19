import { QR_EARLY_WINDOW_MS } from "@/lib/attendance/schedule";
import { DEFAULT_PROJECT_TIMEZONE } from "@/lib/projects/schedule-time";
import type { Project } from "@/types";

export type AttendanceShift = {
  id: string;
  label: string;
  range: string;
  startsAt: number;
  endsAt: number;
};
export type Attendance = {
  id: string;
  name: string;
  email: string;
  phone: string;
  guest: boolean;
  confirmed: boolean;
  pending: boolean;
  reviewed: boolean;
  shift: string | null;
  checkIn: string | null;
  checkOut: string | null;
};
export type AttendanceRoster = {
  id: string;
  title: string;
  method: Project["verification_method"];
  closed: boolean;
  timeZone: string;
  loadedAt: number;
  opensAt: number | null;
  shifts: AttendanceShift[];
  rows: Attendance[];
};

export function formatAttendanceStartTime(
  instant: Date,
  timezone?: string | null,
): string | null {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timezone || DEFAULT_PROJECT_TIMEZONE,
      month: "long",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(instant);
  } catch {
    return null;
  }
}

export const attendanceLabels = {
  waiting: "Not checked in",
  present: "Checked in",
  completed: "Checked out",
  pending: "Needs approval",
  review: "Needs review",
} as const;
export type AttendanceStatus = keyof typeof attendanceLabels;
export type AttendanceEntry = {
  row: Attendance;
  shift?: AttendanceShift;
  status: AttendanceStatus;
};
export type AttendanceFilters = {
  query: string;
  shift: string;
  status: string;
  sort: string;
};
export const initialFilters: AttendanceFilters = {
  query: "",
  shift: "",
  status: "",
  sort: "name",
};
export const pageSize = 40;

export function attendanceClock(timeZone: string) {
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  return (value: string | null) => {
    if (!value) return "—";
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp)
      ? clock.format(timestamp)
      : "Invalid time";
  };
}

function statusFor(row: Attendance, shift?: AttendanceShift): AttendanceStatus {
  if (!row.confirmed || row.pending) return "pending";
  if (!shift || (row.checkOut && !row.checkIn)) return "review";
  if (row.checkIn && !Number.isFinite(Date.parse(row.checkIn))) return "review";
  if (row.checkIn && row.checkOut) {
    return Date.parse(row.checkIn) < Date.parse(row.checkOut)
      ? "completed"
      : "review";
  }
  if (row.reviewed) return "review";
  return row.checkIn ? "present" : "waiting";
}

export function attendanceEntries(roster: AttendanceRoster): AttendanceEntry[] {
  const byShift = new Map(roster.shifts.map((shift) => [shift.id, shift]));
  return roster.rows.map((row) => {
    const shift = row.shift === null ? undefined : byShift.get(row.shift);
    return { row, shift, status: statusFor(row, shift) };
  });
}

export function nextAttendanceStep(
  roster: AttendanceRoster,
  { row, shift, status }: AttendanceEntry,
  now: number,
): { action: "in" | "out" } | { note: string } {
  if (roster.closed) return { note: "Project closed" };
  if (status === "pending")
    return {
      note: row.confirmed ? "Awaiting approval" : "Awaiting guest confirmation",
    };
  if (status === "completed")
    return { note: row.reviewed ? "Reviewed in Hours" : "Complete" };
  if (status === "review" || !shift) return { note: "Review in Hours" };
  if (roster.method === "auto") return { note: "Automatic attendance" };
  if (roster.method !== "manual" && roster.method !== "qr-code")
    return { note: "View only" };
  if (!Number.isFinite(now)) return { note: "Refresh the roster" };
  if (row.checkIn) {
    const start = Date.parse(row.checkIn);
    if (start < shift.startsAt - QR_EARLY_WINDOW_MS || start >= shift.endsAt)
      return { note: "Review in Hours" };
    return { action: "out" };
  }
  if (now < shift.startsAt - QR_EARLY_WINDOW_MS)
    return { note: "Opens 2 hours before shift" };
  if (now >= shift.endsAt) return { note: "Shift ended" };
  return { action: "in" };
}

const byName = new Intl.Collator("en-US", {
  sensitivity: "base",
  numeric: true,
});
export function filterAttendance(
  entries: AttendanceEntry[],
  filters: AttendanceFilters,
) {
  const needle = filters.query.trim().toLowerCase();
  const direction =
    filters.sort === "name-desc" || filters.sort === "recent" ? -1 : 1;
  return entries
    .filter(({ row, status, shift }) => {
      if (filters.status && status !== filters.status) return false;
      // Prefix the value so a role called "all" can be selected like any other.
      if (
        filters.shift &&
        filters.shift !== (shift ? "s:" + shift.id : "unknown")
      )
        return false;
      return (
        !needle ||
        [row.name, row.email, row.phone].some((part) =>
          part.toLowerCase().includes(needle),
        )
      );
    })
    .sort((a, b) => {
      if (filters.sort === "recent" || filters.sort === "earliest") {
        if (!a.row.checkIn !== !b.row.checkIn) return a.row.checkIn ? -1 : 1;
        if (a.row.checkIn && b.row.checkIn) {
          const diff = Date.parse(a.row.checkIn) - Date.parse(b.row.checkIn);
          if (diff) return diff * direction;
        }
      }
      const names = byName.compare(a.row.name, b.row.name);
      if (names) return filters.sort === "name-desc" ? -names : names;
      return (
        (a.shift?.startsAt ?? Infinity) - (b.shift?.startsAt ?? Infinity) ||
        a.row.id.localeCompare(b.row.id)
      );
    });
}
