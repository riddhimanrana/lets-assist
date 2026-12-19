"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import {
  formatShiftStart,
  formatShiftRange,
} from "@/lib/projects/project-shifts";
import { DEFAULT_PROJECT_TIMEZONE } from "@/lib/projects/schedule-time";
import { Camera, TicketCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type { Project } from "@/types";
import { type SignupStatus } from "./user-dashboard-status";

import {
  volunteerAttendanceDuration,
  type VolunteerCertificate,
} from "@/lib/projects/volunteer-attendance-duration";

type Tone = "info" | "success" | "warning" | "destructive";

const TONE_RING: Record<Tone, string> = {
  info: "ring-info/30",
  success: "ring-success/30",
  warning: "ring-warning/30",
  destructive: "ring-destructive/30",
};

interface Fact {
  label: string;
  value: ReactNode;
}

interface Note {
  title: string;
  body: string;
}

/** One signup's state: what it is, the facts, what happens next, one action. */
function StatusCard({
  tone,
  badge,
  title,
  description,
  facts,
  notes,
  children,
}: {
  tone: Tone;
  badge: string;
  title: string;
  description: string;
  facts: Fact[];
  notes?: Note[];
  children?: ReactNode;
}) {
  return (
    <Card className={TONE_RING[tone]}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
        <CardAction>
          <Badge variant={tone}>{badge}</Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4">
        <dl className="grid gap-2 text-sm">
          {facts.map((fact) => (
            <div
              key={fact.label}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5"
            >
              <dt className="text-muted-foreground">{fact.label}</dt>
              <dd className="min-w-0 text-right font-medium wrap-break-word">
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>
        {notes && notes.length > 0 ? (
          <div className="grid gap-3 border-t pt-4">
            {notes.map((note) => (
              <div key={note.title} className="grid gap-0.5">
                <p className="text-sm font-medium">{note.title}</p>
                <p className="text-muted-foreground text-sm">{note.body}</p>
              </div>
            ))}
          </div>
        ) : null}
        {children}
      </CardContent>
    </Card>
  );
}

function attendanceFacts(
  status: SignupStatus,
  certificate: VolunteerCertificate | undefined,
  certificateReadComplete: boolean,
  timezone: string,
): Fact[] {
  const facts: Fact[] = [
    { label: "Session", value: status.sessionDisplayName },
  ];
  const checkIn = status.checkInTime;
  const checkOut = status.checkOutTime;

  if (checkIn) {
    facts.push({
      label: "Check-in",
      value: formatShiftStart(checkIn, timezone),
    });
  }
  if (checkOut) {
    facts.push({
      label: "Check-out",
      value: formatShiftStart(checkOut, timezone),
    });
  }
  {
    const duration = volunteerAttendanceDuration(
      status.signup,
      certificate,
      status.renderState === "hoursPublished" ||
        status.renderState === "awardUnavailable"
        ? { certificateReadComplete }
        : undefined,
    );
    facts.push({
      label:
        status.renderState === "postEventHours"
          ? "Recorded time"
          : "Total hours",
      value: (
        <span className={cn(!duration.isValid && "text-destructive")}>
          {duration.text}
        </span>
      ),
    });
  }
  return facts;
}

/** Renders the card for one signup state, or nothing when it does not apply. */
export function UserSignupStatusCard({
  status,
  project,
  certificate,
  certificateReadComplete,
  onScan,
}: {
  status: SignupStatus;
  project: Project;
  certificate?: VolunteerCertificate;
  certificateReadComplete: boolean;
  onScan: (scheduleId: string) => void;
}) {
  const timezone = project.project_timezone || DEFAULT_PROJECT_TIMEZONE;
  const sessionTime = formatShiftRange(
    status.sessionStartTime,
    status.sessionEndTime,
    timezone,
  );

  switch (status.renderState) {
    case "pendingLinked":
      return (
        <StatusCard
          tone="info"
          badge="Pending"
          title="Signup pending approval"
          description={`Your place at ${project.title} is awaiting confirmation.`}
          facts={[
            { label: "Session", value: status.sessionDisplayName },
            { label: "Time", value: sessionTime },
          ]}
          notes={[
            {
              title: "Next step",
              body: "Check for confirmation before attending. Contact the organizer if the shift is approaching.",
            },
          ]}
        />
      );

    case "awardUnavailable":
      return (
        <StatusCard
          tone="info"
          badge="Service record"
          title={
            certificateReadComplete
              ? "Check your service record"
              : "Checking your service record"
          }
          description={
            certificateReadComplete
              ? "We couldn’t confirm an award for this signup. Check your dashboard or contact the organizer."
              : "Looking for a certificate for this signup."
          }
          facts={attendanceFacts(
            status,
            undefined,
            certificateReadComplete,
            timezone,
          )}
        />
      );

    case "hoursPublished":
      return (
        <StatusCard
          tone="success"
          badge="Published"
          title="Volunteer hours published!"
          description={`Your hours for ${project.title} have been finalized.`}
          facts={attendanceFacts(
            status,
            certificate,
            certificateReadComplete,
            timezone,
          )}
          notes={[
            {
              title: "View your record",
              body: "Your participation details and hours are now available in your volunteer dashboard",
            },
          ]}
        >
          {certificate && (
            <Link
              href={`/certificates/${certificate.id}`}
              className={buttonVariants({
                variant: "outline",
                className: "justify-self-start",
              })}
            >
              <TicketCheck data-icon="inline-start" aria-hidden="true" />
              View certificate
            </Link>
          )}
        </StatusCard>
      );

    case "postEventHours":
      return (
        <StatusCard
          tone="info"
          badge="Awaiting publication"
          title="Attendance recorded"
          description={`Hours for ${project.title} have not been published yet.`}
          facts={attendanceFacts(
            status,
            undefined,
            certificateReadComplete,
            timezone,
          )}
          notes={[
            {
              title: "Check the times",
              body: "The organizer reviews attendance before publishing hours. Contact them if a time is missing or needs a correction.",
            },
          ]}
        />
      );

    case "missedEvent":
      return (
        <StatusCard
          tone="warning"
          badge="Check attendance"
          title="No attendance recorded"
          description={`You were signed up for ${project.title} but no attendance was recorded.`}
          facts={[{ label: "Session", value: status.sessionDisplayName }]}
          notes={[
            {
              title: "Think this is a mistake?",
              body: "If you believe this is an error, please contact the project organizer directly. Your signup status might be updated if there was a check-in issue.",
            },
          ]}
        />
      );

    case "checkedIn": {
      const checkInDisplayTime = status.checkInTime
        ? formatShiftStart(status.checkInTime, timezone)
        : null;
      const checkOutDisplayTime = status.checkOutTime
        ? formatShiftStart(status.checkOutTime, timezone)
        : null;
      const inProgress =
        checkInDisplayTime && !checkOutDisplayTime && !status.isSessionOver;
      const facts: Fact[] = [
        { label: "Session", value: status.sessionDisplayName },
        {
          label: "Status",
          value: checkInDisplayTime
            ? `Checked in at ${checkInDisplayTime}`
            : "Attended",
        },
      ];
      if (checkOutDisplayTime) {
        facts.push({
          label: "Check-out",
          value: `Checked out at ${checkOutDisplayTime}`,
        });
      }
      facts.push({ label: "Session time", value: sessionTime });

      return (
        <StatusCard
          tone="success"
          badge={
            checkOutDisplayTime
              ? "Checked out"
              : inProgress
                ? "Checked in"
                : "Attended"
          }
          title={
            status.checkOutTime
              ? "Attendance completed"
              : "Attendance confirmed"
          }
          description={`Your attendance for ${project.title} is confirmed.`}
          facts={facts}
        >
          {inProgress ? (
            <div className="grid gap-2 text-sm">
              <div className="flex items-baseline justify-between gap-4">
                <span className="text-muted-foreground">Session progress</span>
                <span className="font-medium tabular-nums">
                  {status.remainingTimeFormatted} remaining
                </span>
              </div>
              <Progress
                value={status.progressPercentage ?? 0}
                aria-label={`Session progress: ${Math.round(status.progressPercentage ?? 0)}%`}
              />
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              {checkOutDisplayTime && checkInDisplayTime
                ? "Your time is recorded. The organizer can review it after the shift."
                : "Ask the organizer to confirm your times before hours are published."}
            </p>
          )}
          <Link
            href="/dashboard"
            className={buttonVariants({
              variant: "outline",
              className: "justify-self-start",
            })}
          >
            View volunteer dashboard
          </Link>
        </StatusCard>
      );
    }

    case "checkInOpen": {
      // No check-in card for cancelled or sign-up only projects.
      if (
        project.status === "cancelled" ||
        project.verification_method === "signup-only"
      ) {
        return null;
      }

      const startsAt = formatShiftStart(status.sessionStartTime, timezone);
      const lead = `Check-in for your session ${status.sessionDisplayName} starting at ${startsAt}`;
      let title = "Check-in is open!";
      let badge = "Check-in open";
      let info = `${lead} is now available.`;
      let action: ReactNode = null;

      switch (project.verification_method) {
        case "qr-code":
          info = `${lead} is now available. Scan the QR code provided by the organizer to check in.`;
          action = (
            <Button
              className="justify-self-start"
              aria-label={`Open camera to scan QR code for session ${status.sessionDisplayName}`}
              onClick={() => onScan(status.signup.schedule_id)}
            >
              <Camera data-icon="inline-start" aria-hidden="true" />
              Scan QR code
            </Button>
          );
          break;
        case "manual":
          title = "Check-in required";
          badge = "In person";
          info = `${lead} needs to be done in person. Please find the project organizer when you arrive at the venue.`;
          break;
        case "auto":
          title = "Upcoming session";
          badge = "Automatic";
          info = `${lead} will happen automatically at the start time. No action is required from you.`;
          break;
      }

      return (
        <StatusCard
          tone="info"
          badge={badge}
          title={title}
          description={project.title}
          facts={[
            { label: "Session", value: status.sessionDisplayName },
            { label: "Starts at", value: startsAt },
          ]}
        >
          <p className="text-muted-foreground text-sm">{info}</p>
          {action}
        </StatusCard>
      );
    }

    case "reminder":
      return (
        <StatusCard
          tone="info"
          badge="Upcoming"
          title="Upcoming session"
          description={`You’re signed up for ${project.title}.`}
          facts={[
            { label: "Session", value: status.sessionDisplayName },
            { label: "Starts in", value: status.timeUntilStartFormatted },
            { label: "Session time", value: sessionTime },
          ]}
        >
          <p className="text-muted-foreground text-sm">
            {project.verification_method === "auto"
              ? "Check-in will happen automatically at the start time."
              : project.verification_method === "qr-code"
                ? "Ask the organizer for the QR code. Scanning opens two hours before the shift."
                : "Check in with the organizer when you arrive."}
          </p>
        </StatusCard>
      );

    default:
      return null;
  }
}
