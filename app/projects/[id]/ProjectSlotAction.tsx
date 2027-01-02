"use client";

import { CheckCircle2, Clock, Mail, UserPlus, XCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import { Spinner } from "@/components/ui/spinner";
import { coordinatorMailto } from "./coordinator-mailto";

export interface ProjectSlotActionProps {
  projectTitle: string;
  creatorEmail?: string | null;
  isCreator: boolean;
  isGuest?: boolean;
  isPaused?: boolean;
  isPast: boolean;
  isCancelled: boolean;
  isLoading: boolean;
  isSignedUp: boolean;
  isRejected: boolean;
  isAttended: boolean;
  isPending: boolean;
  isFull: boolean;
  onClick: () => void;
}

function SlotStateLabel({
  isCancelled,
  isPaused,
  isLoading,
  isSignedUp,
  isRejected,
  isAttended,
  isPending,
  isFull,
}: Omit<ProjectSlotActionProps, "isPast" | "onClick">) {
  if (isRejected) {
    return (
      <>
        <XCircle data-icon="inline-start" aria-hidden="true" />
        Rejected
      </>
    );
  }

  if (isAttended) {
    return (
      <HoverCard>
        <HoverCardTrigger
          render={
            <span className="flex items-center gap-1.5">
              <CheckCircle2 aria-hidden="true" />
              Attended
            </span>
          }
        />
        <HoverCardContent className="w-80 p-3">
          <p className="text-sm">
            You have been marked as attended for this slot. Attendance records
            cannot be changed.
          </p>
        </HoverCardContent>
      </HoverCard>
    );
  }

  if (isPending) {
    return (
      <HoverCard>
        <HoverCardTrigger
          render={
            <span className="flex items-center gap-1.5">
              <Clock aria-hidden="true" />
              Pending approval
            </span>
          }
        />
        <HoverCardContent className="w-80 p-3">
          <p className="text-sm">
            Your signup for this slot is pending coordinator approval. You can
            still cancel it if your plans change.
          </p>
        </HoverCardContent>
      </HoverCard>
    );
  }

  if (isSignedUp) {
    return (
      <>
        <XCircle data-icon="inline-start" aria-hidden="true" />
        Cancel signup
      </>
    );
  }

  if (isPaused && !isCancelled) return "Signups paused";

  if (isFull) {
    return "Full";
  }

  if (isLoading) {
    return (
      <>
        <Spinner data-icon="inline-start" />
        Processing...
      </>
    );
  }

  if (isCancelled) {
    return "Unavailable";
  }

  return (
    <>
      <UserPlus data-icon="inline-start" aria-hidden="true" />
      Sign up
    </>
  );
}

/**
 * One signup button per slot, as in the previous project layout.
 * The label and disabled state carry the actual slot's state.
 */
export function ProjectSlotAction({
  isPast,
  onClick,
  ...state
}: ProjectSlotActionProps) {
  // An organizer cannot sign up for their own slot, so this is a note, not a
  // control that looks pressable and is not.
  if (state.isCreator) {
    return (
      <span className="text-muted-foreground text-sm">
        You are the organizer
      </span>
    );
  }
  if (
    state.isGuest &&
    state.isSignedUp &&
    !state.isRejected &&
    !state.isAttended &&
    !state.isCancelled &&
    !isPast
  ) {
    return (
      <div role="status" className="grid max-w-48 gap-1 text-sm sm:text-right">
        <span className="font-medium">Signed up</span>
        <span className="text-muted-foreground text-xs">
          To cancel, use your emailed guest profile link or contact the
          organizer.
        </span>
      </div>
    );
  }
  const signup = (
    <Button
      variant={
        state.isPending
          ? "outline"
          : state.isSignedUp
            ? "secondary"
            : state.isRejected
              ? "destructive"
              : "default"
      }
      onClick={onClick}
      disabled={
        state.isLoading ||
        state.isCancelled ||
        isPast ||
        state.isRejected ||
        state.isAttended ||
        (!state.isSignedUp && (state.isFull || state.isPaused === true))
      }
    >
      {isPast ? "Time passed" : <SlotStateLabel {...state} />}
    </Button>
  );
  if (!state.isRejected || isPast) return signup;
  const contact = coordinatorMailto(
    state.creatorEmail,
    `Regarding rejected signup for: ${state.projectTitle}`,
  );
  if (!contact) return signup;

  // The disabled signup cannot be the only way to reach the contact link.
  return (
    <div className="grid gap-1">
      {signup}
      <a
        href={contact}
        className="text-primary inline-flex min-h-9 items-center justify-center gap-1 text-sm underline underline-offset-4"
        aria-label="Contact project coordinator about rejected signup"
      >
        <Mail className="size-4" aria-hidden="true" />
        Contact coordinator
      </a>
    </div>
  );
}
