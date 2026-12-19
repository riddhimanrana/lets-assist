import {
  getQrAvailability,
  listAttendanceSessions,
  QR_EARLY_WINDOW_MS,
} from "@/lib/attendance/schedule";
import { zonedFormatter } from "@/lib/format/zoned-formatter";
import { getPublishStateKey } from "@/lib/projects/hours-publish-key";
import { DEFAULT_PROJECT_TIMEZONE } from "@/lib/projects/schedule-time";
import type { Project } from "@/types";

const day = zonedFormatter("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
});
const time = zonedFormatter("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

export function organizerSchedule(
  project: Project,
  attendance: Record<string, number>,
) {
  const timezone = project.project_timezone || DEFAULT_PROJECT_TIMEZONE;
  const tracksHours = project.verification_method !== "signup-only";
  const sessions = listAttendanceSessions(project)
    .map((session) => {
      const count = attendance[session.scheduleId];
      const attendedCount =
        Number.isSafeInteger(count) && count > 0 ? count : 0;
      const published =
        tracksHours &&
        project.published?.[getPublishStateKey(project, session.scheduleId)] ===
          true;
      return { ...session, attendedCount, published };
    })
    .sort((a, b) => a.startsAt - b.startsAt || a.endsAt - b.endsAt);
  const start = sessions[0]?.startsAt;
  const end = sessions.reduce<number | undefined>(
    (latest, session) =>
      latest == null || session.endsAt > latest ? session.endsAt : latest,
    undefined,
  );
  const label = (instant: number | undefined) =>
    instant == null
      ? { value: "Unknown", helper: "Check schedule" }
      : {
          value: day(timezone).format(instant),
          helper: time(timezone).format(instant),
        };
  return {
    timezone,
    tracksHours,
    sessions,
    first: label(start),
    last: label(end),
  };
}

export type OrganizerSchedule = ReturnType<typeof organizerSchedule>;

export function organizerPhase(
  project: Project,
  schedule: OrganizerSchedule,
  now: number,
) {
  const { sessions, tracksHours } = schedule;
  const isCancelled = project.status === "cancelled";
  const isQr = project.verification_method === "qr-code";
  const hasCheckIn = isQr || project.verification_method === "manual";
  const current = sessions.find(
    (session) => session.startsAt <= now && now < session.endsAt,
  );
  const next = sessions.find((session) => session.startsAt > now);
  const isCompleted = !isCancelled && sessions.length > 0 && !current && !next;
  const isInProgress = !isCancelled && !!current;
  const isStartingSoon =
    !isCancelled && !current && !!next && next.startsAt - now <= 86_400_000;
  const isBetween =
    !isCancelled && !current && !!next && sessions[0].startsAt <= now;
  const isCheckInOpen =
    !isCancelled &&
    hasCheckIn &&
    (!!current || (!!next && now >= next.startsAt - QR_EARLY_WINDOW_MS));
  const hasQrPreview =
    !isCancelled &&
    isQr &&
    sessions.some((session) => getQrAvailability(session, now) === "preview");
  // The automatic worker may consider some checkouts after 48 hours. The
  // organizer hours tool has no such cutoff, and can handle older corrections.
  const needsReview =
    tracksHours && !isCancelled
      ? sessions.filter(
          (session) =>
            session.endsAt <= now &&
            session.attendedCount > 0 &&
            !session.published,
        )
      : [];
  return {
    isCancelled,
    isStartingSoon,
    isInProgress,
    isCompleted,
    isCheckInOpen,
    hasQrPreview,
    isBetween,
    current,
    next,
    needsReview,
  };
}
