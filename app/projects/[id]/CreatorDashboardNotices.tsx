"use client";

import Link from "next/link";
import { Info, QrCode, UserCheck, Users } from "lucide-react";
import { useHydrated } from "@/hooks/useHydrated";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { Project } from "@/types";
import type { organizerPhase } from "./creator-dashboard-sessions";

type Phase = Omit<
  ReturnType<typeof organizerPhase>,
  "needsReview" | "current" | "next" | "isBetween"
>;

/** Leave the normal tools visible when there is no action to take. */
export function CreatorDashboardNotices({
  project,
  phase,
  onOpenQrCodes,
}: {
  project: Project;
  phase: Phase;
  onOpenQrCodes: () => void;
}) {
  const hydrated = useHydrated();
  const {
    isCancelled,
    isStartingSoon,
    isInProgress,
    isCompleted,
    isCheckInOpen,
    hasQrPreview,
  } = phase;
  if (isCancelled) return null;
  const method = project.verification_method;
  const signupOnly = method === "signup-only";
  const qr = method === "qr-code";
  const showQr = qr && (isCheckInOpen || hasQrPreview);
  const showAttendance =
    !signupOnly && (isInProgress || isCheckInOpen || isCompleted);
  const qrButton = showQr && (
    <Button variant="outline" disabled={!hydrated} onClick={onOpenQrCodes}>
      <QrCode data-icon="inline-start" aria-hidden="true" />
      {isCheckInOpen ? "View QR codes" : "Preview QR codes"}
    </Button>
  );
  if (!isStartingSoon && !isInProgress && !isCheckInOpen && !isCompleted)
    return qrButton || null;
  const title = isCompleted
    ? "Event completed"
    : isInProgress
      ? "Event in progress"
      : isCheckInOpen
        ? "Check-in window open"
        : "Shift starting soon";
  let description: string;
  if (signupOnly) {
    description = isCompleted
      ? "This event collected signups only. It did not track hours."
      : "This project collects signups only. Check the volunteer list before the shift.";
  } else if (isCompleted) {
    description =
      "Review attendance and check the hours page for awards or records that need attention.";
  } else if (method === "auto") {
    description =
      "This project uses automatic check-in. Check the attendance list for updates.";
  } else if (isCheckInOpen) {
    description = qr
      ? "Show volunteers the QR code for their shift."
      : "Record arrival and departure times for the current shift.";
  } else {
    description =
      "Check-in starts two hours before each shift. Review your volunteer list and prepare for arrivals.";
  }
  return (
    <Alert variant={isCompleted ? "success" : "info"}>
      <Info aria-hidden />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {description}
        <div className="mt-2 flex flex-wrap gap-2">
          {qrButton}
          {showAttendance ? (
            <Button
              variant="outline"
              className="no-underline!"
              render={
                <Link
                  prefetch={false}
                  href={`/projects/${project.id}/attendance`}
                />
              }
            >
              <UserCheck aria-hidden data-icon="inline-start" />
              {method === "auto" ? "View attendance" : "Manage attendance"}
            </Button>
          ) : (
            <Button
              variant="outline"
              className="no-underline!"
              render={
                <Link
                  prefetch={false}
                  href={`/projects/${project.id}/signups`}
                />
              }
            >
              <Users aria-hidden data-icon="inline-start" />
              View signups
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  );
}
