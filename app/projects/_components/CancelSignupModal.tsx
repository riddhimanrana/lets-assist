"use client";
import {
  startsWithinOneDay,
  type ScheduleSlotSummary,
} from "../[id]/project-schedule-summary";
import { TimezoneBadge } from "@/components/shared/TimezoneBadge";

import { useState, useRef } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AlertTriangle, Calendar, MapPin, Clock, Loader2 } from "lucide-react";
import { cancelSignup } from "@/app/projects/[id]/actions";
import { toast } from "sonner";

interface CancelSignupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (scheduleId: string) => void; // Callback when cancellation succeeds
  project: ScheduleSlotSummary & { title: string; location: string };
  signupId: string | null;
  scheduleId: string;
}

export function CancelSignupModal({
  isOpen,
  onClose,
  onSuccess,
  project,
  signupId,
  scheduleId,
}: CancelSignupModalProps) {
  const [isLoading, setIsLoading] = useState(false);

  const active = useRef(false);
  const [error, setError] = useState("");
  const isLateCancellation = startsWithinOneDay(project.slot?.start);
  const handleConfirmCancel = async () => {
    if (active.current || !signupId) return;
    active.current = true;
    setError("");
    setIsLoading(true);
    try {
      const result = await cancelSignup(signupId);
      if (result.success !== true) {
        setError(
          result.error || "We couldn’t confirm the cancellation. Try again.",
        );
        return;
      }
      toast.success("Signup cancelled");
      onSuccess(scheduleId);
      onClose();
    } catch {
      setError(
        "We couldn’t confirm the cancellation. Try again or refresh this page.",
      );
    } finally {
      active.current = false;
      setIsLoading(false);
    }
  };
  const formatDate = (dateString: string) => {
    const [year, month, day] = dateString.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    return date.toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  };

  const formatTime = (timeString: string) => {
    const [hours, minutes] = timeString.split(":");
    const date = new Date();
    date.setHours(parseInt(hours), parseInt(minutes));
    return date.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !active.current) onClose();
      }}
    >
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Cancel your signup?</DialogTitle>
          <DialogDescription>
            Cancelling releases your spot. You can sign up again if there’s
            still room.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-lg border p-4 space-y-3">
            <h4 className="font-semibold text-sm">Your shift</h4>
            <div className="space-y-2">
              <div className="flex items-start gap-3">
                <Calendar className="size-4 text-muted-foreground mt-0.5" />
                <div>
                  <div className="text-sm font-medium">{project.title}</div>
                  <div className="text-sm text-muted-foreground">
                    {project.date
                      ? formatDate(project.date)
                      : "Shift time unavailable"}
                    {project.slot?.shiftName && " · " + project.slot.shiftName}
                  </div>
                </div>
              </div>
              {(project.start_time || project.end_time) && (
                <div className="flex items-center gap-3">
                  <Clock className="size-4 text-muted-foreground" />
                  <span className="text-sm">
                    {project.start_time && formatTime(project.start_time)}
                    {project.start_time && project.end_time && " - "}
                    {project.end_time && formatTime(project.end_time)}{" "}
                    <TimezoneBadge
                      timezone={project.project_timezone}
                      date={project.slot?.start ?? project.date}
                    />
                  </span>
                </div>
              )}
              <div className="flex items-center gap-3">
                <MapPin className="size-4 text-muted-foreground" />
                <span className="text-sm">{project.location}</span>
              </div>
            </div>
          </div>

          {isLateCancellation && (
            <Alert variant="warning">
              <AlertTriangle aria-hidden="true" />
              <AlertTitle>The event starts within 24 hours</AlertTitle>
              <AlertDescription>
                Please let the organizer know if they need time to find a
                replacement.
              </AlertDescription>
            </Alert>
          )}
        </div>

        {(!signupId || error) && (
          <p role="alert" className="text-sm text-destructive">
            {!signupId
              ? "We couldn’t identify one active signup for this shift. Refresh the page or contact the organizer."
              : error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={isLoading}>
            Keep signup
          </Button>
          <Button
            variant="destructive"
            onClick={handleConfirmCancel}
            disabled={isLoading || !signupId}
          >
            {isLoading ? (
              <>
                <Loader2
                  data-icon="inline-start"
                  aria-hidden="true"
                  className="animate-spin"
                />
                Cancelling...
              </>
            ) : (
              "Cancel signup"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
