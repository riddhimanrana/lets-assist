"use client";
import { safeConsole } from "@/lib/safe-console";

import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { formatShiftStart } from "@/lib/projects/project-shifts";
import { DEFAULT_PROJECT_TIMEZONE } from "@/lib/projects/schedule-time";
import { useSearchParams } from "next/navigation";
import { Project, Signup } from "@/types";
import { type VolunteerCertificate } from "@/lib/projects/volunteer-attendance-duration";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  getProjectStartDateTime,
  getProjectEndDateTime,
} from "@/utils/project";
import { CheckCircle, Clock, Download, Eye, Info } from "lucide-react";
import { QRCodeScannerModal } from "@/app/projects/_components/QRCodeScannerModal";
import { toast } from "sonner";
import { downloadSignedWaiver } from "@/lib/waiver/download-signed-waiver";
import { getMyProjectFeedback, getMyWaiverSignatures } from "./actions";
import { ProjectFeedbackDialog } from "@/components/projects/ProjectFeedbackDialog";
import {
  Carousel,
  type CarouselApi,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel";
import { buildScheduleReadIndex } from "@/lib/projects/schedule-read-index";
import {
  initialSignupSlide,
  type SignupStatus,
  getSignupStatuses,
  hasUnmatchedSignup,
} from "./user-dashboard-status";
import { UserSignupStatusCard } from "./UserSignupStatusCard";

interface Props {
  project: Project;
  signups: Signup[];
  now: Date;
  certMap: Record<string, VolunteerCertificate>;
}

export default function UserDashboard({
  project,
  signups,
  now,
  certMap,
}: Props) {
  const [isCameraModalOpen, setIsCameraModalOpen] = useState(false);
  const [selectedScheduleForScan, setSelectedScheduleForScan] = useState<
    string | null
  >(null);
  const [isMounted, setIsMounted] = useState(false);

  const [waiverSignatures, setWaiverSignatures] = useState<
    Array<{ id: string; signed_at: string | null; created_at: string }>
  >([]);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Fetch waivers (server-authorized; resilient to RLS)
  useEffect(() => {
    const fetchWaivers = async () => {
      const result = await getMyWaiverSignatures(project.id);
      if ("error" in result) {
        // Fail soft: leave list empty
        safeConsole.error(
          "Application diagnostic from app/projects/[id]/UserDashboard",
          result.error,
        );
        return;
      }
      setWaiverSignatures(result.signatures);
    };
    void fetchWaivers();
  }, [project.id]);

  const downloadWaiver = async (signatureId: string) => {
    try {
      // The route names the file, so a photo upload keeps its real extension.
      await downloadSignedWaiver(signatureId);
      toast.success("Waiver downloaded successfully!");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to download waiver. Please try again.",
      );
    }
  };

  const viewWaiver = (signatureId: string) => {
    window.open(
      `/api/waivers/${signatureId}/preview`,
      "_blank",
      "noopener,noreferrer",
    );
  };

  const projectStartDateTime = useMemo(
    () => getProjectStartDateTime(project),
    [project],
  );
  const projectEndDateTime = useMemo(
    () => getProjectEndDateTime(project),
    [project],
  );
  const isSignupOnly = project.verification_method === "signup-only";
  const untilStart = projectStartDateTime.getTime() - now.getTime();
  const isProjectStartingSoon = untilStart > 0 && untilStart <= 86400000;
  const isProjectProgressing =
    now >= projectStartDateTime && now < projectEndDateTime;
  const isProjectCompleted = now >= projectEndDateTime;
  // --- Private post-project feedback ---
  const attendedFeedbackSignupId = useMemo(
    () => signups.find((signup) => signup.status === "attended")?.id ?? null,
    [signups],
  );
  const [myFeedback, setMyFeedback] = useState<{
    rating: number;
    comment: string | null;
  } | null>(null);
  const [feedbackLoaded, setFeedbackLoaded] = useState(false);
  useEffect(() => {
    if (!isProjectCompleted || !attendedFeedbackSignupId) return;
    let cancelled = false;
    getMyProjectFeedback(project.id)
      .then((result) => {
        if (cancelled) return;
        setMyFeedback(result.feedback);
        setFeedbackLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setFeedbackLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [isProjectCompleted, attendedFeedbackSignupId, project.id]);
  // --- END feedback ---

  const index = useMemo(() => buildScheduleReadIndex(project), [project]);
  const unmatched = hasUnmatchedSignup(signups, index) ? (
    <Alert variant="warning">
      <AlertTitle>One of your signups needs a schedule check</AlertTitle>
      <AlertDescription>
        We couldn’t match your signup to a current session. Please contact the
        project coordinator before signing up again.
      </AlertDescription>
    </Alert>
  ) : null;
  const visibleStatuses = useMemo(
    () => getSignupStatuses(signups, project, now, certMap, index),
    [signups, project, now, certMap, index],
  );

  const openScanner = (scheduleId: string) => {
    setSelectedScheduleForScan(scheduleId);
    setIsCameraModalOpen(true);
  };

  // One notice about the whole event, shown only for sign-up only projects.
  const renderGeneralSignupOnlyAlert = () => {
    if (!isSignupOnly || project.status === "cancelled") return null;

    if (isProjectStartingSoon) {
      return (
        <Alert variant="info">
          <Info aria-hidden="true" />
          <AlertTitle>Event starting soon!</AlertTitle>
          <AlertDescription>
            The signup-only event &quot;{project.title}&quot; is scheduled to
            start within 24 hours.
          </AlertDescription>
        </Alert>
      );
    }
    if (isProjectProgressing) {
      return (
        <Alert variant="warning">
          <Clock aria-hidden="true" />
          <AlertTitle>Event in progress</AlertTitle>
          <AlertDescription>
            The signup-only event &quot;{project.title}&quot; is currently in
            progress.
          </AlertDescription>
        </Alert>
      );
    }
    if (isProjectCompleted) {
      return (
        <Alert variant="success">
          <CheckCircle aria-hidden="true" />
          <AlertTitle>Event completed</AlertTitle>
          <AlertDescription>
            The signup-only event &quot;{project.title}&quot; has finished based
            on its schedule.
          </AlertDescription>
        </Alert>
      );
    }

    return null;
  };

  if (!isMounted) {
    return null;
  }

  // Feedback remains available even if a signup no longer has a status card.
  const feedbackPrompt =
    isProjectCompleted && attendedFeedbackSignupId && feedbackLoaded ? (
      <ProjectFeedbackDialog
        projectId={project.id}
        signupId={attendedFeedbackSignupId}
        initial={myFeedback}
        onSubmitted={setMyFeedback}
      />
    ) : null;

  if (visibleStatuses.length === 0) {
    // Render general alerts and feedback even if no specific signup cards show
    if (!unmatched && !feedbackPrompt && !renderGeneralSignupOnlyAlert()) {
      return null;
    }
    return (
      <div className="mb-6 grid gap-4">
        {unmatched}
        {renderGeneralSignupOnlyAlert()}
        {feedbackPrompt}
      </div>
    );
  }

  const cards = visibleStatuses.map((status) => (
    <UserSignupStatusCard
      key={status.signup.id}
      status={status}
      project={project}
      certificate={certMap[status.signup.id]}
      certificateReadComplete
      onScan={openScanner}
    />
  ));

  return (
    <section className="mb-6 grid gap-4" aria-label="Your signup">
      {unmatched}
      {renderGeneralSignupOnlyAlert()}

      {feedbackPrompt}

      {cards.length === 1 ? (
        cards[0]
      ) : (
        <SignupSessions
          statuses={visibleStatuses}
          cards={cards}
          timezone={project.project_timezone || DEFAULT_PROJECT_TIMEZONE}
        />
      )}

      {project.verification_method === "qr-code" && (
        <QRCodeScannerModal
          isOpen={isCameraModalOpen}
          onClose={() => {
            setIsCameraModalOpen(false);
            setSelectedScheduleForScan(null);
          }}
          projectId={project.id}
          expectedScheduleId={selectedScheduleForScan}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>My signed waivers</CardTitle>
          <CardDescription>
            Download copies of waivers you&apos;ve signed
          </CardDescription>
        </CardHeader>
        <CardContent>
          {waiverSignatures.length > 0 ? (
            <ul className="divide-y">
              {waiverSignatures.map((sig) => (
                <li
                  key={sig.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="grid min-w-0 gap-0.5">
                    <p className="text-sm font-medium wrap-break-word">
                      {project.title}
                    </p>
                    <p className="text-muted-foreground text-sm">
                      Signed{" "}
                      {new Date(
                        sig.signed_at || sig.created_at,
                      ).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      onClick={() => viewWaiver(sig.id)}
                    >
                      <Eye data-icon="inline-start" aria-hidden="true" />
                      View
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => downloadWaiver(sig.id)}
                    >
                      <Download data-icon="inline-start" aria-hidden="true" />
                      Download
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">
              No signed waivers found.
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

function SignupSessions({
  statuses,
  cards,
  timezone,
}: {
  statuses: SignupStatus[];
  cards: ReactNode[];
  timezone: string;
}) {
  const searchParams = useSearchParams();
  const startIndex = initialSignupSlide(statuses, searchParams);
  const [api, setApi] = useState<CarouselApi>();
  // Keep the native picker and accessible slide in sync with touch swipes.
  const subscribe = useCallback(
    (notify: () => void) => {
      api?.on("select", notify).on("reInit", notify);
      return () => {
        api?.off("select", notify).off("reInit", notify);
      };
    },
    [api],
  );
  const current = useSyncExternalStore(
    subscribe,
    () => api?.selectedScrollSnap() ?? startIndex,
    () => startIndex,
  );

  return (
    <Carousel
      className="w-full min-w-0"
      aria-label="Your shifts"
      setApi={setApi}
      opts={{
        align: "start",
        loop: false,
        startIndex,
        breakpoints: { "(prefers-reduced-motion: reduce)": { duration: 0 } },
      }}
    >
      <div className="mb-3 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
        <CarouselPrevious
          aria-label="Previous shift"
          className="static translate-y-0"
        />
        <NativeSelect
          aria-label="Choose a shift"
          className="w-full min-w-0"
          value={current}
          disabled={!api}
          onChange={(event) =>
            api?.scrollTo(Number(event.currentTarget.value), true)
          }
        >
          {statuses.map((status, index) => (
            <NativeSelectOption key={status.signup.id} value={index}>
              {index + 1} of {statuses.length} · {status.sessionDisplayName}
              {"name" in status.slotDetails && status.slotDetails.name
                ? " · " + formatShiftStart(status.sessionStartTime, timezone)
                : ""}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <CarouselNext
          aria-label="Next shift"
          className="static translate-y-0"
        />
      </div>
      <CarouselContent className="-ml-2 md:-ml-4">
        {cards.map((card, i) => (
          <CarouselItem
            key={statuses[i].signup.id}
            className="pl-2 md:pl-4"
            inert={i !== current}
            aria-hidden={i !== current}
            aria-label={`Shift ${i + 1} of ${statuses.length}`}
          >
            {card}
          </CarouselItem>
        ))}
      </CarouselContent>
    </Carousel>
  );
}
