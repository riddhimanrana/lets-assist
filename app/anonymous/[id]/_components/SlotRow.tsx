"use client";

import { useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { tz } from "@date-fns/tz";
import { TimezoneBadge } from "@/components/shared/TimezoneBadge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";

import {
  formatScheduleSlot,
  guestSlotTiming,
  type SlotData,
  type ReceiptProject,
} from "./signup-schedule";
import { cn } from "@/lib/utils";

function SignupStatusBadge({ status }: { status: string }) {
  switch (status) {
    case "approved":
      return <Badge variant="success">Approved</Badge>;
    case "attended":
      return <Badge variant="success">Attended</Badge>;
    case "pending":
      return <Badge variant="warning">Pending</Badge>;
    case "rejected":
      return <Badge variant="destructive">Rejected</Badge>;
    default:
      return (
        <Badge variant="neutral" className="capitalize">
          {status}
        </Badge>
      );
  }
}

/** One line of the signup receipt: the slot, its status, and what follows from it. */
export function SlotRow({
  now,
  slot,
  project,
  isProjectCancelled,
  isConfirmed,
  waiverSignature,
  certificateId,
  onCancel,
  onViewWaiver,
}: {
  now: number;
  slot: SlotData;
  project: ReceiptProject;
  isProjectCancelled: boolean;
  isConfirmed: boolean;
  waiverSignature: SlotData["waiverSignature"];
  certificateId?: string;
  onCancel: () => void;
  onViewWaiver: () => void | Promise<void>;
}) {
  const [waiverLoading, setWaiverLoading] = useState(false);
  const { isProjectOver, hoursLeft, percent } = guestSlotTiming(slot, now);
  const areHoursPublished = slot.published;
  const isInPostEventWindow = hoursLeft > 0;
  const isMissedEvent =
    slot.status === "approved" &&
    !slot.check_in_time &&
    isProjectOver &&
    !areHoursPublished;

  const checkedIn = slot.check_in_time ? Date.parse(slot.check_in_time) : NaN;
  const checkInTimeFormatted =
    Number.isFinite(checkedIn) && slot.endsAt != null
      ? format(checkedIn, "h:mm a", {
          in: tz(project.project_timezone || "America/Los_Angeles"),
        })
      : "";

  const canCancel =
    (isConfirmed || slot.status === "pending") &&
    slot.status !== "rejected" &&
    !isProjectCancelled &&
    !isProjectOver;

  const showProcessing =
    slot.status === "attended" && isInPostEventWindow && !areHoursPublished;
  const showProgress =
    slot.status === "attended" && !!checkInTimeFormatted && !areHoursPublished;
  const showWaiver = project.waiver_required && waiverSignature;

  return (
    <li className="grid gap-3 px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium wrap-break-word">
            {formatScheduleSlot(project, slot.schedule_id)}
          </span>
          {project.project_timezone && (
            <TimezoneBadge timezone={project.project_timezone} />
          )}
        </div>
        <SignupStatusBadge status={slot.status} />
      </div>

      {areHoursPublished && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-success text-sm font-medium">Hours published</p>
          {certificateId && (
            <Link
              href={`/certificates/${certificateId}`}
              className={cn(buttonVariants({ variant: "outline" }))}
            >
              Certificate
            </Link>
          )}
        </div>
      )}

      {showProcessing && (
        <p className="text-warning text-sm">
          Hours being processed ({hoursLeft}{" "}
          {hoursLeft === 1 ? "hour" : "hours"} remaining)
        </p>
      )}

      {isMissedEvent && (
        <p className="text-destructive text-sm">
          No attendance recorded. Contact the organizer if this is an error.
        </p>
      )}

      {showProgress && (
        <div className="grid gap-2">
          <div className="text-muted-foreground flex justify-between text-sm tabular-nums">
            <span>Checked in at {checkInTimeFormatted}</span>
            <span>{percent}%</span>
          </div>
          <Progress
            value={percent}
            aria-label={`Session progress: ${percent}%`}
          />
        </div>
      )}

      {(showWaiver || canCancel) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          {showWaiver ? (
            <div className="text-muted-foreground flex items-center gap-1 text-sm">
              <span>
                Waiver signed{" "}
                {waiverSignature.signed_at
                  ? format(new Date(waiverSignature.signed_at), "MMM d, yyyy")
                  : ""}
              </span>
              <Button
                variant="link"
                className="px-1"
                onClick={async () => {
                  setWaiverLoading(true);
                  try {
                    await onViewWaiver();
                  } finally {
                    setWaiverLoading(false);
                  }
                }}
                disabled={waiverLoading}
              >
                {waiverLoading ? (
                  <Spinner aria-label="Loading waiver" />
                ) : (
                  "View"
                )}
              </Button>
            </div>
          ) : (
            <span />
          )}
          {canCancel && (
            <Button
              variant="destructive-ghost"
              className="-mr-2.5"
              onClick={onCancel}
            >
              Cancel this slot
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
