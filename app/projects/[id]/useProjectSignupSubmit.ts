"use client";
import { safeConsole } from "@/lib/safe-console";

import { useRef, type Dispatch, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type {
  AnonymousSignupData,
  Project,
  WaiverSignatureInput,
} from "@/types";
import type { SignupAttemptResult } from "@/app/projects/_components/useSignupConfirmationAction";
import { shouldSendWaiverWithSlot } from "@/lib/waiver/upload-limits";
import { signUpForProject } from "./actions";
import type { SignupActionResult } from "./server/signup";
import type { AnonymousSlotOption } from "./project-details-types";
import { logSignupClientDebug } from "./signup-client-debug";

type RecordSetter<T> = Dispatch<SetStateAction<Record<string, T>>>;

/**
 * Submits signups: one slot for a signed-in volunteer, or one or more slots
 * for a signed-out volunteer filling the quick sign-up form.
 */
export function useProjectSignupSubmit({
  project,
  demoMode,
  currentScheduleId,
  selectedAnonymousScheduleIds,
  anonymousSlotOptions,
  setLoadingStates,
  setHasSignedUp,
  setRemainingSlots,
  setShowConfirmationAlert,
  setConfirmationEmailAccepted,
  setAnonymousDialogOpen,
  setAnonymousSlotSelectionOpen,
  setShowSignupConfirmation,
  setResendAnonymousId,
  setShowResendDialog,
  closeAnonymousFlows,
  refetchAttendees,
}: {
  project: Project;
  demoMode: boolean;
  currentScheduleId: string;
  selectedAnonymousScheduleIds: string[];
  anonymousSlotOptions: AnonymousSlotOption[];
  setLoadingStates: RecordSetter<boolean>;
  setHasSignedUp: RecordSetter<boolean>;
  setRemainingSlots: RecordSetter<number>;
  setShowConfirmationAlert: (open: boolean) => void;
  setConfirmationEmailAccepted: (accepted: boolean) => void;
  setAnonymousDialogOpen: (open: boolean) => void;
  setAnonymousSlotSelectionOpen: (open: boolean) => void;
  setShowSignupConfirmation: (open: boolean) => void;
  setResendAnonymousId: (id: string | null) => void;
  setShowResendDialog: (open: boolean) => void;
  closeAnonymousFlows: () => void;
  refetchAttendees: () => Promise<void>;
}) {
  const router = useRouter();

  const guestInFlight = useRef(false);

  // The server has already saved the signup. Refresh failures must not
  // trigger a second submission or keep the dialog busy.
  const refreshAfterSignup = async () => {
    try {
      await refetchAttendees();
    } catch (error) {
      safeConsole.error("Could not update the signup roster", error);
    }
    try {
      router.refresh();
    } catch (error) {
      safeConsole.error("Could not refresh project details", error);
    }
  };

  // Signed-in volunteers confirm one slot at a time.
  const handleSignUp = async (
    scheduleId: string,
    volunteerComment?: string,
    waiverSignature?: WaiverSignatureInput | null,
    formData?: Record<string, unknown>,
  ): Promise<SignupAttemptResult> => {
    setLoadingStates((prev) => ({ ...prev, [scheduleId]: true }));
    // Reset alert state on new signup attempt
    setShowConfirmationAlert(false);

    try {
      if (demoMode) {
        await new Promise((resolve) => window.setTimeout(resolve, 350));
        toast.info("This is just a demo.", {
          description:
            "No signup was created. Real projects save this signup and update the roster.",
        });
        setAnonymousDialogOpen(false);
        setAnonymousSlotSelectionOpen(false);
        setShowSignupConfirmation(false);
        return { success: true };
      }

      logSignupClientDebug({
        step: "action_start",
        projectId: project.id,
        scheduleId,
        isAnonymous: false,
        hasVolunteerComment: Boolean(volunteerComment),
        hasWaiverSignature: Boolean(waiverSignature),
        hasFormData: Boolean(formData && Object.keys(formData).length > 0),
      });

      const result = await signUpForProject(
        project.id,
        scheduleId,
        undefined,
        volunteerComment,
        waiverSignature,
        formData,
      );

      logSignupClientDebug({
        step: "action_result",
        projectId: project.id,
        scheduleId,
        result,
      });

      if (result.error) {
        toast.error(result.error);
        return { success: false, error: result.error };
      }
      if (result.success) {
        // Check if user has Google Calendar connected
        let calendarSynced = false;
        if (result.signupId && result.projectId) {
          try {
            const statusResponse = await fetch(
              "/api/calendar/connection-status",
            );
            const statusData = await statusResponse.json();

            // API returns 'connected' not 'isConnected'
            if (statusData.connected) {
              // Automatically sync to calendar
              const syncResponse = await fetch("/api/calendar/add-signup", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  signup_id: result.signupId,
                  project_id: result.projectId,
                  schedule_id: scheduleId,
                }),
              });

              if (syncResponse.ok) {
                calendarSynced = true;
              }
            }
          } catch (error) {
            safeConsole.error("Error syncing to calendar:", error);
            // Don't fail the signup if calendar sync fails
          }
        }

        // Success toast with calendar info
        toast.success(
          calendarSynced
            ? "Successfully signed up and added to Google Calendar!"
            : "Successfully signed up!",
          {
            duration: 5000,
          },
        );

        // Update local state to reflect the successful signup
        setHasSignedUp((prev) => ({ ...prev, [scheduleId]: true }));
        setRemainingSlots((prev) => ({
          ...prev,
          [scheduleId]: Math.max(0, (prev[scheduleId] || 0) - 1),
        }));

        void refreshAfterSignup();
        return { success: true };
      }
      const error = "The signup response was incomplete. Please try again.";
      toast.error(error);
      return { success: false, error };
    } catch (error) {
      safeConsole.error(
        "[signup-client-debug]",
        JSON.stringify({
          step: "client_exception",
          projectId: project.id,
          scheduleId,
          error,
        }),
      );
      const message = "An unexpected error occurred. Please try again.";
      toast.error(message);
      return { success: false, error: message };
    } finally {
      setLoadingStates((prev) => ({ ...prev, [scheduleId]: false }));
    }
  };

  const handleAnonymousSubmit = async (
    values: AnonymousSignupData,
    waiverSignature?: WaiverSignatureInput | null,
    formData?: Record<string, unknown>,
  ): Promise<string | undefined> => {
    if (guestInFlight.current) return;
    const scheduleIds = Array.from(
      new Set(
        (selectedAnonymousScheduleIds.length
          ? selectedAnonymousScheduleIds
          : [currentScheduleId]
        ).filter(Boolean),
      ),
    );
    if (!scheduleIds.length) return "Select a slot before signing up.";

    guestInFlight.current = true;
    const setBusy = (busy: boolean) =>
      setLoadingStates((prev) => {
        const next = { ...prev };
        for (const id of scheduleIds) next[id] = busy;
        return next;
      });
    setBusy(true);
    setShowConfirmationAlert(false);

    try {
      if (demoMode) {
        toast.info("This is just a demo.", {
          description: "No signup was created.",
        });
        closeAnonymousFlows();
        return;
      }

      let saved = 0;
      let needsConfirmation = false;
      let confirmationAccepted = false;
      let continuationToken: string | undefined;
      let resendId: string | undefined;
      const alreadyPending: string[] = [];
      const errors: string[] = [];
      const titles = new Map(
        anonymousSlotOptions.map(({ scheduleId, title }) => [
          scheduleId,
          title,
        ]),
      );
      let interrupted: string | undefined;

      for (const [index, scheduleId] of scheduleIds.entries()) {
        let result: SignupActionResult;
        try {
          result = await signUpForProject(
            project.id,
            scheduleId,
            {
              ...values,
              selectedSlotCount: scheduleIds.length,
              skipConfirmationEmail: Boolean(continuationToken),
              continuationToken,
            },
            values.comment,
            shouldSendWaiverWithSlot(continuationToken)
              ? waiverSignature
              : null,
            formData,
          );
        } catch {
          result = {};
        }

        const title = titles.get(scheduleId) || `slot ${index + 1}`;
        if (result?.error) {
          if (result.canResend && result.anonymousSignupId) {
            resendId = result.anonymousSignupId;
            alreadyPending.push(title);
          } else {
            errors.push(
              scheduleIds.length === 1
                ? result.error
                : `${title}. ${result.error}`,
            );
          }
          continue;
        }
        if (!result?.success) {
          // The server may have saved this slot. Stop without replaying writes
          // and still show confirmation instructions for earlier successes.
          const left = scheduleIds.length - index - 1;
          const slot =
            scheduleIds.length === 1
              ? "your signup"
              : `your signup for ${title}`;
          interrupted = `We couldn't verify ${slot}. Please check your email or contact the organizer before trying again.`;
          if (left)
            interrupted += ` We skipped ${left} remaining slot${left === 1 ? "" : "s"}.`;
          break;
        }

        saved += 1;
        continuationToken =
          result.anonymousContinuationToken || continuationToken;
        confirmationAccepted ||= result.confirmationDelivery === "accepted";
        needsConfirmation ||= Boolean(result.needsConfirmation);
        if (!result.needsConfirmation) {
          setHasSignedUp((prev) => ({ ...prev, [scheduleId]: true }));
          setRemainingSlots((prev) => ({
            ...prev,
            [scheduleId]: Math.max(0, (prev[scheduleId] || 0) - 1),
          }));
        }
      }

      if (alreadyPending.length && (saved || interrupted)) {
        toast.info(
          alreadyPending.length === 1
            ? `${alreadyPending[0]} is already awaiting email confirmation.`
            : `Already awaiting email confirmation for ${alreadyPending.join(", ")}.`,
        );
      }
      if (!saved && (!resendId || interrupted)) return interrupted ?? errors[0];
      closeAnonymousFlows();
      if (interrupted) toast.error(interrupted, { duration: 10000 });
      if (errors.length) {
        toast.error(
          errors.length === 1
            ? errors[0]
            : `${errors[0]} (+${errors.length - 1} more)`,
        );
      }
      if (!saved && resendId) {
        setResendAnonymousId(resendId);
        setShowResendDialog(true);
        return;
      }

      if (needsConfirmation) {
        setConfirmationEmailAccepted(confirmationAccepted);
        setShowConfirmationAlert(true);
      }
      toast.success(
        needsConfirmation
          ? saved > 1
            ? `Signup initiated for ${saved} slots!`
            : "Signup initiated!"
          : saved > 1
            ? `Successfully signed up for ${saved} slots!`
            : "Successfully signed up!",
        {
          description: needsConfirmation
            ? confirmationAccepted
              ? "Please check your email to confirm your signup."
              : "We couldn't confirm email delivery. Check your inbox or request a new confirmation link."
            : confirmationAccepted
              ? "Check your email for your private guest profile. No confirmation is needed."
              : undefined,
          duration: 5000,
        },
      );

      if (!needsConfirmation) {
        void refreshAfterSignup();
      }
    } finally {
      guestInFlight.current = false;
      setBusy(false);
    }
  };

  return { handleSignUp, handleAnonymousSubmit };
}
