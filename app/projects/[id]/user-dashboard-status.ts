import {
  listAttendanceSessions,
  QR_EARLY_WINDOW_MS,
} from "@/lib/attendance/schedule";
import { buildScheduleReadIndex } from "@/lib/projects/schedule-read-index";
import { isActiveProjectSignupStatus } from "@/lib/projects/availability";

import { format, formatDistanceStrict, parseISO } from "date-fns";
import type { Project, Signup } from "@/types";
import { formatTimeTo12Hour } from "@/lib/utils";
import {
  isVolunteerSessionPublished,
  matchVolunteerCertificate,
  type VolunteerCertificate,
} from "@/lib/projects/volunteer-attendance-duration";
import { getSlotDetails } from "@/utils/project";

export function hasUnmatchedSignup(
  signups: Signup[],
  index: Map<string, string | null>,
) {
  return signups.some(
    (signup) =>
      isActiveProjectSignupStatus(signup.status) &&
      !index.get(signup.schedule_id),
  );
}

function formatRemainingTime(minutes: number) {
  if (minutes <= 0) return "Session ended";
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return [hours ? `${hours}h` : "", remainder ? `${remainder}m` : ""]
    .filter(Boolean)
    .join(" ");
}

type SlotDetails = NonNullable<ReturnType<typeof getSlotDetails>>;

function getSessionDisplayName(
  project: Project,
  calendarDate: string,
  details: SlotDetails,
): string {
  // If multiRole event with named roles, keep using the role name
  if ("name" in details && details.name) {
    return details.name;
  }
  // For oneTime events, show "Main Event"
  else if (project.schedule?.oneTime) {
    return "Main event";
  }
  // For multiDay events, format the date nicely with time
  else if (project.schedule?.multiDay && calendarDate) {
    // Format the date from the session start time and include time info
    const formattedDate = format(parseISO(calendarDate), "MMMM d, yyyy");
    const formattedStartTime = formatTimeTo12Hour(details.startTime);
    const formattedEndTime = formatTimeTo12Hour(details.endTime);
    return `${formattedDate} (${formattedStartTime} - ${formattedEndTime})`;
  }
  // Default fallback
  return "Session";
}

/**
 * Works out, for each of the volunteer's signups, which state card to show:
 * a reminder, open check-in, attendance, processing hours, published hours,
 * a missed event, or a signup still waiting on the coordinator.
 */
export function getSignupStatuses(
  signups: Signup[],
  project: Project,
  now: Date,
  certMap: Record<string, VolunteerCertificate>,
  index = buildScheduleReadIndex(project),
) {
  const sessions = new Map(
    listAttendanceSessions(project).map((session) => [
      session.scheduleId,
      session,
    ]),
  );
  return signups
    .map((signup) => {
      if (!isActiveProjectSignupStatus(signup.status)) return null;
      const id = index.get(signup.schedule_id);
      const session = id ? sessions.get(id) : null;
      if (!session) return null;
      const details = getSlotDetails(project, session.scheduleId);
      if (!details) return null;
      const startTime = new Date(session.startsAt);
      const endTime = new Date(session.endsAt);
      const sessionDisplayName = getSessionDisplayName(
        project,
        session.date,
        details,
      );
      const checkIn = signup.check_in_time
        ? new Date(signup.check_in_time)
        : null;
      const checkOut = signup.check_out_time
        ? new Date(signup.check_out_time)
        : null;
      const sessionOver = now >= endTime;
      const attended = signup.status === "attended" || !!checkIn || !!checkOut;
      const published = isVolunteerSessionPublished(
        project,
        signup.schedule_id,
      );
      const certificate = certMap[signup.id];
      const untilStart = session.startsAt - now.getTime();
      const isSignupOnly = project.verification_method === "signup-only";
      let renderState:
        | "hoursPublished"
        | "awardUnavailable"
        | "pendingLinked"
        | "missedEvent"
        | "postEventHours"
        | "checkedIn"
        | "checkInOpen"
        | "reminder";

      // Publishing a session is not proof that a particular volunteer earned
      // credit. Only their matching certificate can supply a published award.
      if (
        published &&
        certificate &&
        matchVolunteerCertificate(project, signup, certificate)
      ) {
        renderState = "hoursPublished";
      } else if (project.status === "cancelled") {
        return null;
      } else if (signup.status === "pending") {
        renderState = "pendingLinked";
      } else if (isSignupOnly) {
        return null;
      } else if (attended && published) {
        renderState = "awardUnavailable";
      } else if (sessionOver) {
        renderState = attended ? "postEventHours" : "missedEvent";
      } else if (attended) {
        renderState = "checkedIn";
      } else if (untilStart <= QR_EARLY_WINDOW_MS) {
        renderState = "checkInOpen";
      } else {
        renderState = "reminder";
      }

      const duration = checkIn ? session.endsAt - checkIn.getTime() : 0;
      const progressPercentage =
        checkIn && duration > 0
          ? Math.min(
              100,
              Math.max(
                0,
                ((now.getTime() - checkIn.getTime()) / duration) * 100,
              ),
            )
          : sessionOver
            ? 100
            : 0;
      return {
        signup,
        slotDetails: details,
        sessionStartTime: startTime,
        sessionEndTime: endTime,
        isSessionOver: sessionOver,
        checkInTime: checkIn,
        checkOutTime: checkOut,
        progressPercentage,
        remainingTimeFormatted: formatRemainingTime(
          Math.ceil((session.endsAt - now.getTime()) / 60000),
        ),
        timeUntilStartFormatted:
          untilStart > 0 ? formatDistanceStrict(startTime, now) : "",
        sessionDisplayName,
        renderState,
      };
    })
    .filter((status) => status !== null);
}

export type SignupStatus = NonNullable<
  ReturnType<typeof getSignupStatuses>[number]
>;

type SessionCard = Pick<
  SignupStatus,
  "signup" | "renderState" | "sessionStartTime"
>;

function sessionPriority({ renderState, signup }: SessionCard) {
  if (
    renderState === "checkedIn" &&
    signup.check_in_time &&
    !signup.check_out_time
  )
    return 0;
  if (renderState === "checkInOpen") return 1;
  if (renderState === "reminder") return 2;
  return 3;
}

/** A bookmarked link can highlight a recorded check-in. It never creates one.
 * Otherwise prefer a live session or the next confirmed shift, keeping the
 * volunteer’s original signup order intact. */
export function initialSignupSlide(
  statuses: readonly SessionCard[],
  params: Pick<URLSearchParams, "getAll">,
) {
  const requests = params.getAll("checkedIn");
  const schedules = params.getAll("schedule");
  if (
    requests.length === 1 &&
    requests[0] === "true" &&
    schedules.length === 1 &&
    schedules[0]
  ) {
    const linked = statuses.findIndex(
      ({ signup }) =>
        signup.schedule_id === schedules[0] &&
        (signup.status === "attended" || signup.status === "approved") &&
        signup.check_in_time != null,
    );
    if (linked !== -1) return linked;
  }

  let selected = 0;
  for (let i = 1; i < statuses.length; i++) {
    const priority = sessionPriority(statuses[i]);
    const best = sessionPriority(statuses[selected]);
    if (
      priority < best ||
      (priority === best &&
        priority < 3 &&
        statuses[i].sessionStartTime < statuses[selected].sessionStartTime)
    ) {
      selected = i;
    }
  }
  return selected;
}
