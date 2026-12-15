"use client";
import { safeConsole } from "@/lib/safe-console";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  User,
  Mail,
  Phone,
  Calendar,
  MapPin,
  Clock,
  Loader2,
} from "lucide-react";
import { getUserProfile } from "@/app/projects/[id]/actions";
import { toast } from "sonner";
import { TimezoneBadge } from "@/components/shared/TimezoneBadge";
import { WaiverSigningDialog } from "@/components/waiver/WaiverSigningDialog";
import { useWaiverDefinitionLoad } from "@/components/waiver/waiver-signing/WaiverDefinitionLoadContext";
import { Check, PenTool, ArrowLeft } from "lucide-react";
import type {
  Project,
  WaiverSignatureInput,
  WaiverDefinitionFull,
} from "@/types";
import { ModernFormRenderer } from "@/components/forms/ModernFormRenderer";
import type { FormSchema } from "@/lib/forms/engine";
import {
  SignupConfirmationActionContent,
  SignupConfirmationActionFeedback,
  SignupConfirmationActionFrame,
} from "./SignupConfirmationActionFeedback";
import { calendarSignupReturn } from "./calendar-signup-return";
import { SignupConfirmationCalendar } from "./SignupConfirmationCalendar";

interface UserProfile {
  full_name: string | null;
  email: string | null;
  phone: string | null;
}

interface SignupConfirmationModalProps {
  userId: string;
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (
    comment?: string,
    waiverSignature?: WaiverSignatureInput | null,
    formData?: Record<string, unknown>,
  ) => void | Promise<void>;
  enableVolunteerComments?: boolean;
  waiverRequired?: boolean;
  waiverAllowUpload?: boolean;
  waiverDisableEsignature?: boolean;
  waiverPdfUrl?: string | null;
  waiverDefinition?: WaiverDefinitionFull | null;
  signupFormSchema?: FormSchema | null;
  project: {
    id: string;
    title: string;
    date: string;
    location: string;
    start_time?: string;
    end_time?: string;
    project_timezone?: string;
  };
  scheduleId: string;
  isLoading?: boolean;
  error?: string | null;
}

export function SignupConfirmationModal({
  userId,
  isOpen,
  onClose,
  onConfirm,
  enableVolunteerComments = false,
  waiverRequired = false,
  waiverAllowUpload = true,
  waiverDisableEsignature = false,
  waiverPdfUrl = null,
  waiverDefinition = null,
  signupFormSchema = null,
  project,
  scheduleId,
  isLoading = false,
  error = null,
}: SignupConfirmationModalProps) {
  const [step, setStep] = useState<"confirmation" | "custom-form">(
    "confirmation",
  );
  const [formData, setFormData] = useState<Record<string, unknown> | null>(
    null,
  );
  const [currentUserProfile, setCurrentUserProfile] =
    useState<UserProfile | null>(null);
  const [isFetchingProfile, setIsFetchingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [waiverSignature, setWaiverSignature] =
    useState<WaiverSignatureInput | null>(null);
  const [isWaiverDialogOpen, setIsWaiverDialogOpen] = useState(false);
  // Signing waits for the project's waiver form to load.
  const waiverFormLoading = useWaiverDefinitionLoad().status === "loading";

  // Calendar connection state
  const [calendarConnected, setCalendarConnected] = useState(false);
  const [connectedEmail, setConnectedEmail] = useState<string | null>(null);
  const [checkingConnection, setCheckingConnection] = useState(false);
  const [connectingCalendar, setConnectingCalendar] = useState(false);
  const [comment, setComment] = useState("");

  useEffect(() => {
    if (!isOpen) {
      setComment("");
      setWaiverSignature(null);
      setFormData(null);
      setStep("confirmation");
    }
  }, [isOpen]);

  useEffect(() => {
    const fetchUserProfile = async () => {
      if (!isOpen) {
        return;
      }

      if (currentUserProfile) return;

      setIsFetchingProfile(true);
      setProfileError(null);

      try {
        const result = await getUserProfile();

        if (result.error) {
          setProfileError(result.error);
          setCurrentUserProfile(null);
        } else if (result.profile) {
          setCurrentUserProfile(result.profile);
        }
      } catch (error) {
        safeConsole.error("Error fetching user profile:", error);
        setProfileError(
          "An unexpected error occurred while fetching your information.",
        );
        setCurrentUserProfile(null);
      } finally {
        setIsFetchingProfile(false);
      }
    };

    fetchUserProfile();
  }, [isOpen, currentUserProfile]);

  // Check calendar connection status
  useEffect(() => {
    const checkCalendarConnection = async () => {
      if (!isOpen) return;

      // Check if we just returned from OAuth
      const justConnected = sessionStorage.getItem("calendarJustConnected");
      if (justConnected === "true") {
        sessionStorage.removeItem("calendarJustConnected");
        // Small delay to ensure connection is saved
        await new Promise((resolve) => setTimeout(resolve, 500));
      }

      setCheckingConnection(true);
      try {
        const response = await fetch("/api/calendar/connection-status");
        const data = await response.json();

        // API returns 'connected' not 'isConnected'
        setCalendarConnected(data.connected || false);
        setConnectedEmail(data.calendar_email || null);
      } catch (error) {
        safeConsole.error("Error checking calendar connection:", error);
        setCalendarConnected(false);
        setConnectedEmail(null);
      } finally {
        setCheckingConnection(false);
      }
    };

    checkCalendarConnection();
  }, [isOpen]);

  const handleConnectCalendar = async () => {
    setConnectingCalendar(true);
    try {
      // Store modal state before OAuth
      sessionStorage.setItem(
        "signupModalState",
        calendarSignupReturn(project.id, userId, scheduleId),
      );

      // Build return URL for this project
      const returnUrl = `/projects/${project.id}`;

      // Redirect to OAuth
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = `/api/google/oauth/connect?purpose=personal_calendar&scopes=calendar&return_to=${encodeURIComponent(returnUrl)}`;
    } catch (error) {
      safeConsole.error("Failed to connect calendar:", error);
      toast.error("Connection Failed", {
        description:
          error instanceof Error
            ? error.message
            : "Failed to connect Google Calendar",
      });
      setConnectingCalendar(false);
    }
  };

  const handleDownloadICal = () => {
    // Import the iCal utilities
    import("@/utils/ical").then(
      ({ generateProjectICalFile, downloadICalFile, generateICalFilename }) => {
        try {
          // We need to create a minimal project object with the schedule
          const projectData: Project = {
            id: project.id,
            title: project.title,
            description: "",
            location: project.location,
            event_type: "oneTime",
            schedule: {
              oneTime: {
                date: project.date,
                startTime: project.start_time || "00:00",
                endTime: project.end_time || "23:59",
                volunteers: 1,
              },
            },
            verification_method: "manual",
            require_login: false,
            creator_id: "",
            status: "upcoming",
            visibility: "public",
            pause_signups: false,
            profiles: {
              full_name: "",
              email: "",
              avatar_url: null,
              username: "",
              created_at: "",
            },
            created_at: "",
            published: {},
          };

          const icalContent = generateProjectICalFile(projectData, scheduleId);
          const filename = generateICalFilename(projectData, scheduleId);
          downloadICalFile(icalContent, filename);

          toast.success("iCal Downloaded", {
            description: "Open the file to add the event to your calendar app",
          });
        } catch (error) {
          safeConsole.error("Failed to download iCal:", error);
          toast.error("Download Failed", {
            description: "Failed to download calendar file",
          });
        }
      },
    );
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

  const handleConfirm = () => {
    if (isLoading) return;
    if (signupFormSchema && step === "confirmation") {
      setStep("custom-form");
      return;
    }

    const trimmed = comment.trim();
    // Use type assertion if needed, as the action accepts compatible structure
    onConfirm(
      trimmed.length > 0 ? trimmed : undefined,
      waiverSignature as WaiverSignatureInput,
      formData || undefined,
    );
  };

  const handleCustomFormSubmit = (data: Record<string, unknown>) => {
    if (isLoading) return;
    setFormData(data);
    const trimmed = comment.trim();
    onConfirm(
      trimmed.length > 0 ? trimmed : undefined,
      waiverSignature as WaiverSignatureInput,
      data,
    );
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

  const waiverSatisfied = !waiverRequired || !!waiverSignature;
  const canConfirm =
    !isLoading &&
    !isFetchingProfile &&
    !profileError &&
    !!currentUserProfile &&
    waiverSatisfied;

  const handleWaiverComplete = async (input: WaiverSignatureInput) => {
    setWaiverSignature(input);
    setIsWaiverDialogOpen(false);
  };

  return (
    <SignupConfirmationActionFrame
      isOpen={isOpen}
      onClose={onClose}
      isLoading={isLoading}
    >
      <SignupConfirmationActionContent isLoading={isLoading}>
        <DialogHeader>
          <div className="flex items-center gap-2">
            {step === "custom-form" && (
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 -ml-2"
                onClick={() => setStep("confirmation")}
                disabled={isLoading}
                aria-label="Back to signup confirmation"
              >
                <ArrowLeft className="size-4" aria-hidden="true" />
              </Button>
            )}
            <DialogTitle>
              {step === "confirmation"
                ? "Confirm your sign-up"
                : "Tournament registration"}
            </DialogTitle>
          </div>
          <DialogDescription>
            {step === "confirmation"
              ? "Please review your information and event details before confirming your signup."
              : "Please complete the following information required for this tournament."}
          </DialogDescription>
        </DialogHeader>

        <SignupConfirmationActionFeedback error={error} isLoading={isLoading} />

        {step === "confirmation" ? (
          <>
            <div className="space-y-6">
              {/* User Information */}
              <div className="space-y-3">
                <h4 className="font-semibold text-sm">Your information</h4>
                {isFetchingProfile ? (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" />
                    Loading your information...
                  </div>
                ) : profileError ? (
                  <div className="text-sm text-destructive">{profileError}</div>
                ) : currentUserProfile ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-3">
                      <User className="size-4 text-muted-foreground" />
                      <span className="text-sm">
                        {currentUserProfile.full_name || "No name provided"}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <Mail className="size-4 text-muted-foreground" />
                      <span className="text-sm">
                        {currentUserProfile.email || "No email provided"}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <Phone className="size-4 text-muted-foreground" />
                      <span className="text-sm">
                        {currentUserProfile.phone || "No phone number provided"}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="text-sm text-muted-foreground">
                    Could not load user information.
                  </div>
                )}
              </div>

              {/* Event Information */}
              <div className="space-y-3">
                <h4 className="font-semibold text-sm text-text">
                  Event details
                </h4>
                <div className="space-y-2">
                  <div className="flex items-start gap-3">
                    <Calendar className="size-4 text-muted-foreground mt-0.5" />
                    <div>
                      <div className="text-sm font-medium">{project.title}</div>
                      <div className="text-sm text-muted-foreground">
                        {formatDate(project.date)}
                      </div>
                    </div>
                  </div>
                  {(project.start_time || project.end_time) && (
                    <div className="flex items-center gap-3">
                      <Clock className="size-4 text-muted-foreground" />
                      <div className="flex items-center gap-2">
                        <span className="text-sm">
                          {project.start_time && formatTime(project.start_time)}
                          {project.start_time && project.end_time && " - "}
                          {project.end_time && formatTime(project.end_time)}
                        </span>
                        {project.project_timezone && (
                          <TimezoneBadge timezone={project.project_timezone} />
                        )}
                      </div>
                    </div>
                  )}
                  <div className="flex items-center gap-3">
                    <MapPin className="size-4 text-muted-foreground" />
                    <span className="text-sm">{project.location}</span>
                  </div>
                </div>
              </div>

              {waiverRequired && (
                <div className="space-y-3 pt-3 border-t">
                  <h4 className="font-semibold text-sm text-text">
                    Waiver Agreement
                  </h4>
                  <p className="text-sm text-muted-foreground mb-4">
                    You must sign the waiver to participate in this event.
                  </p>

                  {!waiverSignature ? (
                    <Button
                      onClick={() => setIsWaiverDialogOpen(true)}
                      className="w-full sm:w-auto"
                      disabled={isLoading || waiverFormLoading}
                    >
                      <PenTool className="size-4 mr-2" />
                      Sign Waiver
                    </Button>
                  ) : (
                    <div className="flex items-center justify-between p-3 bg-success/10 border border-success/80 rounded-lg">
                      <div className="flex items-center gap-2">
                        <div className="size-8 rounded-full bg-success/20 flex items-center justify-center text-success">
                          <Check className="size-4" />
                        </div>
                        <div className="text-sm font-medium text-success">
                          Waiver Signed
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setIsWaiverDialogOpen(true)}
                        className="text-muted-foreground"
                        disabled={isLoading}
                      >
                        Edit
                      </Button>
                    </div>
                  )}

                  <WaiverSigningDialog
                    isOpen={isWaiverDialogOpen}
                    onClose={() => setIsWaiverDialogOpen(false)}
                    onComplete={handleWaiverComplete}
                    waiverDefinition={waiverDefinition}
                    waiverPdfUrl={waiverPdfUrl}
                    defaultSignerName={currentUserProfile?.full_name || ""}
                    defaultSignerEmail={currentUserProfile?.email || ""}
                    allowUpload={waiverAllowUpload}
                    disableEsignature={waiverDisableEsignature}
                  />
                </div>
              )}

              {enableVolunteerComments && (
                <div className="space-y-3 pt-3 border-t">
                  <div className="flex justify-between items-center">
                    <h4 className="font-semibold text-sm text-text">
                      Comment (Optional)
                    </h4>
                    <span
                      className={`text-xs ${comment.length > 100 ? "text-destructive" : "text-muted-foreground"}`}
                    >
                      {comment.length}/100
                    </span>
                  </div>
                  <Textarea
                    placeholder="Add a note for the organizer..."
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    rows={2}
                    maxLength={100}
                    className="resize-none text-sm"
                    disabled={isLoading}
                  />
                  <div className="text-xs text-muted-foreground">
                    Brief note visible to the organizer.
                  </div>
                </div>
              )}

              <SignupConfirmationCalendar
                calendarConnected={calendarConnected}
                checkingConnection={checkingConnection}
                connectedEmail={connectedEmail}
                connectingCalendar={connectingCalendar}
                isLoading={isLoading}
                onConnect={handleConnectCalendar}
                onDownloadICal={handleDownloadICal}
              />
            </div>

            <DialogFooter className="mt-6 pt-6 border-t">
              <Button
                variant="outline"
                onClick={onClose}
                disabled={isLoading || isFetchingProfile}
              >
                Cancel
              </Button>
              <Button
                onClick={handleConfirm}
                className="mb-2"
                disabled={!canConfirm}
              >
                {isLoading
                  ? "Signing up..."
                  : isFetchingProfile
                    ? "Loading..."
                    : signupFormSchema
                      ? "Next: registration"
                      : "Confirm sign-up"}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <div className="py-4">
            {signupFormSchema ? (
              <ModernFormRenderer
                schema={signupFormSchema}
                title={project.title}
                description="Tournament Registration Form"
                onSubmit={handleCustomFormSubmit}
                isSubmitting={isLoading}
                userEmail={currentUserProfile?.email || undefined}
              />
            ) : null}
          </div>
        )}
      </SignupConfirmationActionContent>
    </SignupConfirmationActionFrame>
  );
}
