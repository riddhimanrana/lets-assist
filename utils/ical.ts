import { DEFAULT_PROJECT_TIMEZONE } from "@/lib/projects/schedule-time";
import type { Project } from "@/types";
import { buildScheduleReadIndex } from "@/lib/projects/schedule-read-index";
import {
  listProjectShifts,
  projectShiftWindow,
} from "@/lib/projects/project-shifts";

type CalendarProject = Pick<
  Project,
  | "id"
  | "title"
  | "description"
  | "location"
  | "schedule"
  | "event_type"
  | "project_timezone"
>;
export type CalendarShift = {
  projectId: string;
  scheduleId: string;
  title: string;
  location: string;
  start: Date;
  end: Date;
  shiftName?: string | null;
  description?: string;
  tentative?: boolean;
  organizerName?: string;
  organizerEmail?: string;
};

function instant(date: Date) {
  // TZDate.toISOString() preserves a zone offset. A fresh Date represents the
  // same instant and prints a true UTC value before the Z suffix is written.
  return new Date(date.getTime())
    .toISOString()
    .replace(/[-:]/gu, "")
    .replace(/\.\d{3}Z$/u, "Z");
}

function text(value: string) {
  return value
    .replace(/\\/gu, "\\\\")
    .replace(/\r\n?|\n/gu, "\\n")
    .replace(/[,;]/gu, (match) => "\\" + match);
}

// RFC 5545 §3.1 counts UTF-8 octets, including the continuation space.
function foldLine(value: string) {
  const chunks: string[] = [];
  let line = "",
    bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0)!;
    const size = code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
    if (bytes + size > 75) {
      chunks.push(line);
      line = " ";
      bytes = 1;
    }
    line += char;
    bytes += size;
  }
  chunks.push(line);
  return chunks.join("\r\n");
}

function projectUrl(id: string) {
  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : process.env.NEXT_PUBLIC_SITE_URL;
  if (!origin) return null;
  try {
    const url = new URL("/projects/" + encodeURIComponent(id), origin);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {
    // A bad site origin must not invent a link or prevent an offline download.
  }
  return null;
}

function eventLines(shift: CalendarShift, stamp: string) {
  if (!shift.projectId || !shift.scheduleId || !(shift.end > shift.start))
    throw new Error("A valid shift is required for calendar download.");
  const label = shift.shiftName?.trim()
    ? shift.title + " - " + shift.shiftName.trim()
    : shift.title;
  const lines = [
    "BEGIN:VEVENT",
    "UID:" +
      text(shift.projectId + "-" + shift.scheduleId + "@lets-assist.com"),
    "DTSTAMP:" + stamp,
    "DTSTART:" + instant(shift.start),
    "DTEND:" + instant(shift.end),
    "SUMMARY:" + text(label),
  ];
  if (shift.description) lines.push("DESCRIPTION:" + text(shift.description));
  if (shift.location) lines.push("LOCATION:" + text(shift.location));
  if (
    shift.organizerName &&
    shift.organizerEmail &&
    /^[^@\s,;:<>"]+@[^@\s,;:<>"]+$/u.test(shift.organizerEmail)
  ) {
    const name = shift.organizerName.replace(/[\r\n"]/gu, " ");
    lines.push('ORGANIZER;CN="' + name + '":mailto:' + shift.organizerEmail);
  }
  const url = projectUrl(shift.projectId);
  if (url) lines.push("URL:" + url);
  lines.push(
    "SEQUENCE:0",
    shift.tentative ? "STATUS:TENTATIVE" : "STATUS:CONFIRMED",
    "BEGIN:VALARM",
    "TRIGGER:-PT15M",
    "ACTION:DISPLAY",
    "DESCRIPTION:" + text("Reminder: " + label),
    "END:VALARM",
    "END:VEVENT",
  );
  return lines;
}

function calendar(shifts: CalendarShift[]) {
  if (!shifts.length) throw new Error("No matching calendar shifts.");
  const stamp = instant(new Date());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Let's Assist//Calendar Integration//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];
  for (const shift of shifts) lines.push(...eventLines(shift, stamp));
  lines.push("END:VCALENDAR", "");
  return lines.map(foldLine).join("\r\n");
}

export function generateShiftICalFile(shift: CalendarShift) {
  return calendar([shift]);
}

export function generateProjectICalFile(
  project: CalendarProject,
  scheduleId?: string,
  organizerName?: string,
  organizerEmail?: string,
  tentative = false,
): string {
  const shifts = listProjectShifts(project);
  if (!shifts.length) throw new Error("No project schedule.");
  const canonical =
    scheduleId === undefined
      ? null
      : buildScheduleReadIndex(project).get(scheduleId);
  const selected =
    scheduleId === undefined
      ? shifts
      : shifts.filter((slot) => slot.id === canonical);
  if (scheduleId !== undefined && selected.length !== 1)
    throw new Error("The requested shift could not be resolved.");
  return calendar(
    selected.map((shift) => {
      const window = projectShiftWindow(
        shift,
        project.project_timezone || DEFAULT_PROJECT_TIMEZONE,
      );
      if (!window) throw new Error("Invalid project shift time.");
      return {
        ...window,
        projectId: project.id,
        scheduleId: shift.id,
        title: project.title,
        shiftName: shift.name,
        location: project.location,
        description: project.description,
        organizerName,
        organizerEmail,
        tentative,
      };
    }),
  );
}

export function createICalBlob(content: string): Blob {
  return new Blob([content], { type: "text/calendar;charset=utf-8" });
}

export function downloadICalFile(
  content: string,
  filename: string = "event.ics",
) {
  const url = URL.createObjectURL(createICalBlob(content));
  const link = document.createElement("a");
  try {
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function generateICalFilename(
  project: Pick<Project, "title">,
  scheduleId?: string,
) {
  const slug = (input: string) =>
    input
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/gu, "");
  const title = slug(project.title) || "volunteer-shift";
  const slot = scheduleId ? slug(scheduleId) : "";
  return (
    Array.from(title + (slot ? "-" + slot : ""))
      .slice(0, 60)
      .join("") + ".ics"
  );
}
