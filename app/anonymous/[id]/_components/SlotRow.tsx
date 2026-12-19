"use client";

import { useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";

import {
  guestSlotTiming,
  receiptDate,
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
  onCancel,
  onViewWaiver,
}: {
  now: number;
  slot: SlotData;
  project: ReceiptProject;
  isProjectCancelled: boolean;
  isConfirmed: boolean;
  onCancel: () => void;
  onViewWaiver: () => void | Promise<void>;
}) {
  const { waiverSignature, certificateId } = slot;
  const [waiverLoading, setWaiverLoading] = useState(false);
  const { isProjectOver, percent } = guestSlotTiming(slot, now);
  const areHoursPublished = slot.published && Boolean(certificateId);
  const tracksHours = project.verification_method !== "signup-only";
  const attended =
    slot.status === "attended" || !!slot.check_in_time || !!slot.check_out_time;
  const isMissedEvent =
    tracksHours &&
    !isProjectCancelled &&
    slot.status === "approved" &&
    !attended &&
    isProjectOver &&
    !areHoursPublished;

  const checkInTimeFormatted =
    slot.endsAt != null ? receiptDate(slot.check_in_time, project, "time") : "";

  const canCancel =
    (slot.status === "pending" ||
      (isConfirmed && slot.status === "approved")) &&
    !attended &&
    !slot.published &&
    !isProjectCancelled &&
    !isProjectOver &&
    slot.endsAt != null;
  const showProcessing =
    tracksHours &&
    attended &&
    isProjectOver &&
    !areHoursPublished &&
    !isProjectCancelled;
  const showProgress =
    tracksHours &&
    !isProjectOver &&
    !isProjectCancelled &&
    !!checkInTimeFormatted &&
    !slot.check_out_time &&
    !areHoursPublished;
  const showWaiver = project.waiver_required && waiverSignature;

  return (
    <li className="grid gap-3 px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium wrap-break-word">
            {slot.scheduleLabel}
          </span>
        </div>
        <SignupStatusBadge status={slot.status} />
      </div>

      {areHoursPublished && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-success text-sm font-medium">Hours published</p>
          {certificateId && (
            <Link
              prefetch={false}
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
          {slot.published
            ? "We couldn’t confirm an award for this signup. Check with your organizer."
            : "Attendance recorded. Hours are awaiting publication."}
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
                  ? receiptDate(waiverSignature.signed_at, project, "date")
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
