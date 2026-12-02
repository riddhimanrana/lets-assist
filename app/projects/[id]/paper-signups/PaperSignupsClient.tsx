"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, FileWarning } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/layout/PageHeader";
import { ProjectToolBreadcrumb } from "../ProjectToolBreadcrumb";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

import { describeAttendanceFailure } from "@/lib/projects/paper-signup/review-state";
import { startManualAttendance } from "./manual-actions";
import { ScheduleSlotStep } from "./ScheduleSlotStep";
import { CaptureStep } from "./CaptureStep";
import { ReviewTable } from "./ReviewTable";
import { discardPaperScanBatch, retryPaperScanCertificates } from "./actions";
import { findPaperScanSlot, isPaperScanSlotPublished } from "./slot-match";

export interface PaperScanSlotOption {
  id: string;
  aliases?: string[];
  publishKey?: string;
  label: string;
  windowStartsAt: number;
  windowEndsAt: number;
}

export interface PaperScanBatchView {
  id: string;
  scheduleId: string;
  status:
    "draft" | "extracting" | "review" | "failed" | "committed" | "committing";
  imageCount: number;
  pagesNeedingReview?: number[];
  inputMethod?: "scan" | "manual";
}

export interface PaperScanRowView {
  id: string;
  sheetRowNumber: number;
  imageId: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  checkInTime: string | null;
  checkOutTime: string | null;
  signaturePresent: boolean;
  overallConfidence: number;
  fieldConfidence: {
    name: number;
    email: number;
    phone: number;
    timeIn: number | null;
    timeOut: number | null;
  };
  matchKind: string;
  matchSignupId: string | null;
  matchScore: number | null;
  matchReasons: string[];
  decision: "pending" | "include" | "exclude";
  outcome: string;
  outcomeDetail: string | null;
  savedAttendance?: boolean;
  attendanceIntervals: import("@/lib/projects/paper-signup/intervals").AttendanceInterval[];
  reviewAcknowledged: boolean;
  identityConfirmed: boolean;
  timeExceptionReason: string | null;
  reviewRevision: number;
  /** Facts the server recorded while reading the sheet; null for manual rows. */
  hints?: {
    photoNumber: number | null;
    pageNumber: number | null;
    printedRowNumber: number | null;
    printedRoster: boolean;
    meridiemAssumed: boolean;
    otherSession: boolean;
  } | null;
}

export interface CommitSummary {
  created: number;
  updated: number;
  rosterOnly: number;
  reconciled?: number;
  overCapacity: number;
  failed: Array<{ rowId: string; detail: string }>;
  certificatesIssued: number;
  certificateErrors: string[];
  notificationsQueued: number;
}

interface PaperSignupsClientProps {
  projectId: string;
  projectTitle: string;
  projectTimezone: string;
  projectStatus: string;
  publishedState: Record<string, boolean>;
  slotOptions: PaperScanSlotOption[];
  initialBatch: PaperScanBatchView | null;
  initialRows: PaperScanRowView[];
  activeWindow: { startsAt: number; endsAt: number } | null;
  initialMode?: "scan" | "manual";
  /** Session chosen for the organizer, for example by a sheet's QR code. */
  initialSlotId?: string | null;
}

type Step = "slot" | "capture" | "review" | "done";

export function PaperSignupsClient({
  projectId,
  projectTitle,
  projectTimezone,
  projectStatus,
  publishedState,
  slotOptions,
  initialBatch,
  initialRows,
  activeWindow,
  initialMode = "scan",
  initialSlotId = null,
}: PaperSignupsClientProps) {
  // Scanning a project with one session has nothing to choose.
  const presetSlotId =
    initialMode === "scan"
      ? (initialSlotId ?? (slotOptions.length === 1 ? slotOptions[0].id : null))
      : null;
  const router = useRouter();
  const [creatingManual, setCreatingManual] = useState(false);
  const [navigating, startNavigation] = useTransition();
  const starting = creatingManual || navigating;
  const [manualRequestId] = useState(() => crypto.randomUUID());
  const openReview = (newBatch: PaperScanBatchView) => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("batch") === newBatch.id) {
      setBatch(newBatch);
      setStep("review");
      router.refresh();
    } else {
      url.searchParams.set("batch", newBatch.id);
      startNavigation(() =>
        router.replace(url.pathname + url.search, { scroll: false }),
      );
    }
  };
  const startManual = async () => {
    if (!selectedSlotId) return;
    setCreatingManual(true);
    try {
      const result = await startManualAttendance({
        projectId,
        scheduleId: selectedSlotId,
        requestId: manualRequestId,
      });
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      openReview({
        id: result.batchId,
        scheduleId: selectedSlotId,
        status: "review",
        imageCount: 0,
        inputMethod: "manual",
      });
    } finally {
      setCreatingManual(false);
    }
  };

  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(
    findPaperScanSlot(slotOptions, initialBatch?.scheduleId)?.id ??
      initialBatch?.scheduleId ??
      presetSlotId,
  );
  const [batch, setBatch] = useState<PaperScanBatchView | null>(initialBatch);
  const [commitSummary, setCommitSummary] = useState<CommitSummary | null>(
    null,
  );
  const [discarding, setDiscarding] = useState(false);
  const [retryingCertificates, setRetryingCertificates] = useState(false);

  const [step, setStep] = useState<Step>(() => {
    if (initialBatch && ["review", "committed"].includes(initialBatch.status))
      return "review";
    if (initialBatch || presetSlotId) return "capture";
    return "slot";
  });

  const selectedSlot = useMemo(
    () => findPaperScanSlot(slotOptions, selectedSlotId),
    [slotOptions, selectedSlotId],
  );

  const handleDiscard = async () => {
    if (!batch) return;
    setDiscarding(true);
    const result = await discardPaperScanBatch({
      projectId,
      batchId: batch.id,
    });
    setDiscarding(false);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    toast.success("Scan discarded.");
    setBatch(null);
    setStep("slot");
    const url = new URL(window.location.href);
    if (url.searchParams.has("batch")) {
      url.searchParams.delete("batch");
      url.searchParams.set("mode", batch.inputMethod ?? initialMode);
      router.replace(url.pathname + url.search, { scroll: false });
    } else {
      router.refresh();
    }
  };

  const retryCertificates = async () => {
    if (!batch || !commitSummary) return;
    setRetryingCertificates(true);
    const result = await retryPaperScanCertificates({
      projectId,
      batchId: batch.id,
    });
    setRetryingCertificates(false);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    setCommitSummary((current) =>
      current
        ? {
            ...current,
            certificatesIssued:
              current.certificatesIssued + result.certificatesIssued,
            certificateErrors: result.certificateErrors,
          }
        : current,
    );
    if (result.certificateErrors.length === 0) {
      toast.success("Certificate issuance retry completed.");
    }
  };

  return (
    <div className="container mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-6">
      <PageHeader
        breadcrumb={
          <ProjectToolBreadcrumb
            projectId={projectId}
            projectTitle={projectTitle}
            current="Paper attendance"
          />
        }
        title="Paper attendance"
        description="Photograph the completed sheets or enter attendance by hand. Nothing is saved until you have checked it."
      />

      {projectStatus !== "completed" && step !== "done" && (
        <Alert variant="info">
          <FileWarning aria-hidden="true" />
          <AlertTitle>This event hasn&apos;t finished yet</AlertTitle>
          <AlertDescription>
            Sheets are usually scanned after the event ends. You can still scan
            now, but hours can only be published once the session is over.
          </AlertDescription>
        </Alert>
      )}

      {step === "slot" && (
        <div className="space-y-3">
          <ScheduleSlotStep
            slotOptions={slotOptions}
            timezone={projectTimezone}
            selectedSlotId={selectedSlotId}
            manual={initialMode === "manual"}
            busy={starting}
            onSelect={setSelectedSlotId}
            onContinue={() =>
              initialMode === "manual"
                ? void startManual()
                : selectedSlotId && setStep("capture")
            }
          />
          {initialMode !== "manual" && (
            <Button
              variant="outline"
              disabled={!selectedSlotId || starting}
              onClick={startManual}
            >
              {starting ? "Opening attendance…" : "Add attendance manually"}
            </Button>
          )}
        </div>
      )}

      {step === "capture" && selectedSlot && (
        <CaptureStep
          projectId={projectId}
          slot={selectedSlot}
          existingBatch={batch}
          onBack={() => setStep("slot")}
          onUseNewPhotos={() => setBatch(null)}
          onExtracted={openReview}
        />
      )}

      {step === "review" && batch && (
        <ReviewTable
          projectId={projectId}
          batch={batch}
          initialRows={initialRows}
          timezone={projectTimezone}
          window={
            activeWindow ??
            (selectedSlot
              ? {
                  startsAt: selectedSlot.windowStartsAt,
                  endsAt: selectedSlot.windowEndsAt,
                }
              : null)
          }
          sessionPublished={Boolean(
            publishedState[batch.scheduleId] ||
            isPaperScanSlotPublished(selectedSlot, publishedState),
          )}
          discarding={discarding}
          onDiscard={handleDiscard}
          onCommitted={(summary) => {
            setCommitSummary(summary);
            if (summary.failed.length === 0) setStep("done");
            router.refresh();
          }}
        />
      )}

      {step === "done" && commitSummary && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2 className="size-5 text-primary" />
              Attendance saved
            </CardTitle>
            <CardDescription>
              Next, publish the hours. Publishing awards the hours and emails
              each volunteer their certificate.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <ul className="space-y-1 text-sm">
              <li>
                <strong>{commitSummary.created}</strong> new attendance records
                created
              </li>
              <li>
                <strong>{commitSummary.updated}</strong> existing signups marked
                attended
              </li>
              <li>
                <strong>{commitSummary.rosterOnly}</strong> roster-only entries
                (no email)
              </li>
              {!!commitSummary.reconciled && (
                <li>
                  <strong>{commitSummary.reconciled}</strong> saved roster
                  entries matched to existing attendance. No additional hours
                  awarded.
                </li>
              )}
              {commitSummary.overCapacity > 0 && (
                <li>
                  <strong>{commitSummary.overCapacity}</strong> recorded over
                  the slot capacity
                </li>
              )}
              {commitSummary.notificationsQueued > 0 && (
                <li>
                  <strong>{commitSummary.notificationsQueued}</strong>{" "}
                  attendance notifications queued
                </li>
              )}
              {commitSummary.certificatesIssued > 0 && (
                <li>
                  <strong>{commitSummary.certificatesIssued}</strong>{" "}
                  certificates issued (this session&apos;s hours were already
                  published)
                </li>
              )}
            </ul>
            {commitSummary.certificateErrors.length > 0 && (
              <Alert variant="destructive">
                <AlertTitle>
                  Attendance saved; certificates need attention
                </AlertTitle>
                <AlertDescription className="space-y-3">
                  <p>
                    Retry issuance now. If delivery still fails, use the Hours
                    page&apos;s certificate resend after confirming the
                    recipient addresses.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={retryingCertificates}
                      onClick={retryCertificates}
                    >
                      {retryingCertificates
                        ? "Retrying…"
                        : "Retry certificate issuance"}
                    </Button>
                    <Button asChild type="button" variant="outline">
                      <Link href={`/projects/${projectId}/hours`}>
                        Open Hours
                      </Link>
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>
            )}
            {commitSummary.failed.length > 0 && (
              <Alert variant="destructive">
                <AlertTitle>
                  {commitSummary.failed.length} row
                  {commitSummary.failed.length > 1 ? "s" : ""} could not be
                  recorded
                </AlertTitle>
                <AlertDescription>
                  {commitSummary.failed
                    .map((failure) => describeAttendanceFailure(failure.detail))
                    .join(" · ")}
                </AlertDescription>
              </Alert>
            )}
            <div className="flex flex-col gap-2 pt-2 sm:flex-row">
              <Button asChild>
                <Link href={`/projects/${projectId}/hours`}>
                  Review &amp; publish hours
                </Link>
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setBatch(null);
                  setCommitSummary(null);
                  // More pages from the same session go straight to the camera.
                  setStep(selectedSlot ? "capture" : "slot");
                }}
              >
                Scan more sheets
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
