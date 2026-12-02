"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ScanText } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Progress } from "@/components/ui/progress";
import { createClient as createBrowserSupabaseClient } from "@/lib/supabase/client";
import { scanPagesNeedingReview } from "@/lib/projects/paper-signup/scan-warnings";
import { downscaleImageFiles } from "@/components/projects/paper-signup/useImageDownscale";
import { PaperScanCameraInput } from "@/components/projects/paper-signup/PaperScanCameraInput";
import {
  PAPER_SCAN_MAX_IMAGES,
  PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE,
} from "@/lib/ai/paper-signup-schema";
import { useHydrated } from "@/hooks/useHydrated";

import { createPaperScanBatch, queueOrphanedPaperScanUploads } from "./actions";
import { CapturePhotoGrid, type PendingPhoto } from "./CapturePhotoGrid";
import { paperScanSlotMatches } from "./slot-match";
import {
  roundPhotoRange,
  roundsSummary,
  splitIntoRounds,
  type FinishedRound,
} from "./scan-rounds";
import type {
  PaperScanBatchView,
  PaperScanSlotOption,
} from "./PaperSignupsClient";

interface PendingCleanup {
  cleanupToken: string;
  objectPaths: string[];
}

interface CaptureStepProps {
  projectId: string;
  slot: PaperScanSlotOption;
  existingBatch: PaperScanBatchView | null;
  onBack: () => void;
  onUseNewPhotos: () => void;
  onExtracted: (batch: PaperScanBatchView) => void;
}

type Phase =
  | { kind: "collecting" }
  | { kind: "compressing"; index: number; total: number; roundLabel: string }
  | { kind: "uploading"; index: number; total: number; roundLabel: string }
  | { kind: "scanning"; roundLabel: string };

const SCAN_REQUEST_TIMEOUT_MS = 285_000;
const RECOVERY_POLL_INTERVAL_MS = 2_000;
const RECOVERY_POLL_BUDGET_MS = 315_000;

const photoKey = (file: File) =>
  `${file.name}-${file.size}-${file.lastModified}`;

export function CaptureStep({
  projectId,
  slot,
  existingBatch,
  onBack,
  onUseNewPhotos,
  onExtracted,
}: CaptureStepProps) {
  const hydrated = useHydrated();
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: "collecting" });
  const [pendingCleanup, setPendingCleanup] = useState<PendingCleanup | null>(
    null,
  );
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const busy = phase.kind !== "collecting" || cleanupBusy;
  const controlsDisabled = !hydrated || busy;
  const retryBatch =
    existingBatch &&
    paperScanSlotMatches(slot, existingBatch.scheduleId) &&
    ["draft", "failed"].includes(existingBatch.status) &&
    existingBatch.imageCount > 0
      ? existingBatch
      : null;
  const cleanupStorageKey = `paper-scan-orphan-cleanup:${projectId}`;

  useEffect(() => {
    const stored = window.localStorage.getItem(cleanupStorageKey);
    if (!stored) return;
    try {
      const parsed = JSON.parse(stored) as PendingCleanup;
      if (
        typeof parsed.cleanupToken === "string" &&
        Array.isArray(parsed.objectPaths) &&
        parsed.objectPaths.every((path) => typeof path === "string")
      ) {
        setPendingCleanup(parsed);
        return;
      }
    } catch {
      // Invalid browser-local recovery data must not block a fresh scan.
    }
    window.localStorage.removeItem(cleanupStorageKey);
  }, [cleanupStorageKey]);

  useEffect(() => {
    if (existingBatch?.status !== "extracting") return;

    let active = true;
    const supabase = createBrowserSupabaseClient();
    const check = async () => {
      const { data, error } = await supabase
        .from("project_paper_scan_batches")
        .select("status")
        .eq("id", existingBatch.id)
        .eq("project_id", projectId)
        .maybeSingle();
      if (active && !error && data?.status !== "extracting") {
        window.location.reload();
      }
    };

    void check();
    const intervalId = window.setInterval(
      () => void check(),
      RECOVERY_POLL_INTERVAL_MS,
    );
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [existingBatch?.id, existingBatch?.status, projectId]);

  const rememberPendingCleanup = (cleanup: PendingCleanup) => {
    window.localStorage.setItem(cleanupStorageKey, JSON.stringify(cleanup));
    setPendingCleanup(cleanup);
  };

  const releaseOrphanedUploads = async (cleanup: PendingCleanup) => {
    const queueResult = await queueOrphanedPaperScanUploads({
      projectId,
      cleanupToken: cleanup.cleanupToken,
      objectPaths: cleanup.objectPaths,
    }).catch(() => ({ error: "Cleanup request failed." }));
    if ("success" in queueResult) {
      window.localStorage.removeItem(cleanupStorageKey);
      return true;
    }
    if ("registered" in queueResult) {
      // The batch-registration response was lost after commit. Preserve the
      // now-referenced evidence and reload into the durable batch instead of
      // treating it as an orphan or deleting it through the browser policy.
      window.localStorage.removeItem(cleanupStorageKey);
      window.location.replace(`/projects/${projectId}/paper-signups`);
      return true;
    }
    return false;
  };

  const retryOrphanCleanup = async () => {
    if (!pendingCleanup) return;
    setCleanupBusy(true);
    const released = await releaseOrphanedUploads(pendingCleanup);
    setCleanupBusy(false);
    if (released) {
      setPendingCleanup(null);
      toast.success("Uploaded photos were safely released.");
      return;
    }
    toast.error(
      "Cleanup still could not be saved. Please retry before leaving.",
    );
  };

  const addFiles = (files: File[]) => {
    setPhotos((current) => {
      const existing = new Set(current.map((photo) => photo.key));
      const additions = files
        .filter((file) => !existing.has(photoKey(file)))
        .slice(0, PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE - current.length)
        .map((file) => ({
          key: photoKey(file),
          file,
        }));
      if (current.length + files.length > PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE) {
        toast.warning(
          `Up to ${PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE} photos at a time.`,
        );
      }
      return [...current, ...additions];
    });
  };

  const removePhoto = (key: string) => {
    setPhotos((current) => current.filter((photo) => photo.key !== key));
  };

  /**
   * Reads one scan: uploads and registers new photos (or reuses a saved
   * scan's photos), then asks the server to read them. Returns null when it
   * failed; recovery or navigation has then already been handled.
   */
  const scanRound = async (
    files: File[],
    round: { index: number; count: number },
  ): Promise<{ batch: PaperScanBatchView; finished: FinishedRound } | null> => {
    const supabase = createBrowserSupabaseClient();
    const batchDir = crypto.randomUUID();
    const cleanupToken = crypto.randomUUID();
    const uploadedPaths: string[] = [];
    let registeredBatchId: string | null = retryBatch?.id ?? null;
    let imageCount = retryBatch?.imageCount ?? 0;
    const roundLabel =
      round.count > 1 ? ` (scan ${round.index + 1} of ${round.count})` : "";

    try {
      if (registeredBatchId === null) {
        setPhase({
          kind: "compressing",
          index: 0,
          total: files.length,
          roundLabel,
        });
        const downscaled = await downscaleImageFiles(files, {
          onProgress: (index, total) =>
            setPhase({ kind: "compressing", index, total, roundLabel }),
        });

        const images: Array<{
          objectPath: string;
          sequence: number;
          byteSize: number;
          contentType: string;
        }> = [];
        for (let index = 0; index < downscaled.length; index++) {
          setPhase({
            kind: "uploading",
            index,
            total: downscaled.length,
            roundLabel,
          });
          const item = downscaled[index];
          const extension =
            item.file.type === "image/png"
              ? "png"
              : item.file.type === "image/webp"
                ? "webp"
                : "jpg";
          const objectPath = `paper_signups/${projectId}/${batchDir}/${index}_${crypto
            .randomUUID()
            .replace(/-/g, "")}.${extension}`;

          const { error: uploadError } = await supabase.storage
            .from("paper-signup-scans")
            .upload(objectPath, item.file, {
              contentType: item.file.type,
              metadata: { cleanupToken },
            });
          if (uploadError) {
            throw new Error("One of the photos failed to upload.");
          }
          uploadedPaths.push(objectPath);
          images.push({
            objectPath,
            sequence: index,
            byteSize: item.file.size,
            contentType: item.file.type,
          });
        }

        const batchResult = await createPaperScanBatch({
          projectId,
          scheduleId: slot.id,
          images,
        });
        if ("error" in batchResult) {
          throw new Error(batchResult.error);
        }
        registeredBatchId = batchResult.batchId;

        imageCount = images.length;
      }

      setPhase({ kind: "scanning", roundLabel });
      const scanController = new AbortController();
      const scanTimeoutId = window.setTimeout(
        () => scanController.abort(),
        SCAN_REQUEST_TIMEOUT_MS,
      );
      const response = await fetch("/api/ai/scan-signup-sheet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId: registeredBatchId }),
        signal: scanController.signal,
      }).finally(() => window.clearTimeout(scanTimeoutId));
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.error ?? "Scanning failed. Please try again.");
      }

      const pagesNeedingReview = scanPagesNeedingReview(payload.warnings ?? []);
      return {
        batch: {
          id: registeredBatchId,
          scheduleId: retryBatch?.scheduleId ?? slot.id,
          status: "review",
          imageCount,
          ...(pagesNeedingReview.length ? { pagesNeedingReview } : {}),
        },
        finished: {
          rowCount: payload.rowCount,
          imagesProcessed: payload.imagesProcessed,
          pagesNeedingReview,
        },
      };
    } catch (error) {
      // Only uploads that never became part of a batch are orphans. Once the
      // batch exists, an extraction response can be lost after the server has
      // already advanced it to review, so deleting those photos would destroy
      // evidence that the recovered review still needs.
      if (registeredBatchId === null && uploadedPaths.length > 0) {
        const cleanup = { cleanupToken, objectPaths: uploadedPaths };
        if (!(await releaseOrphanedUploads(cleanup))) {
          rememberPendingCleanup(cleanup);
        }
      }
      toast.error(
        error instanceof Error ? error.message : "Something went wrong.",
      );
      if (registeredBatchId !== null) {
        // The extraction request may have completed even when its response was
        // lost. Wait until the durable batch leaves its in-progress states so
        // a reload cannot race the worker and present a second uploader while
        // the first scan is still being processed.
        const batchId = registeredBatchId;
        const recoveryDeadline = Date.now() + RECOVERY_POLL_BUDGET_MS;
        while (Date.now() < recoveryDeadline) {
          await new Promise((resolve) => window.setTimeout(resolve, 1_000));
          const { data: recoveredBatch, error: recoveryError } = await supabase
            .from("project_paper_scan_batches")
            .select("status")
            .eq("id", batchId)
            .eq("project_id", projectId)
            .maybeSingle();

          if (recoveryError) continue;
          if (
            recoveredBatch === null ||
            recoveredBatch.status === "draft" ||
            recoveredBatch.status === "review" ||
            recoveredBatch.status === "failed" ||
            recoveredBatch.status === "committed" ||
            recoveredBatch.status === "discarded"
          ) {
            window.location.replace(
              `/projects/${projectId}/paper-signups?batch=${batchId}`,
            );
            return null;
          }
        }
        // Never leave the browser in an endless spinner when RLS, connectivity,
        // or a provider outage prevents recovery polling. The durable batch and
        // its photos remain intact; a reload can resume review or show the
        // current failure state.
        window.location.replace(
          `/projects/${projectId}/paper-signups?batch=${batchId}`,
        );
        return null;
      }
      setPhase({ kind: "collecting" });
      return null;
    }
  };

  const scan = async () => {
    if (retryBatch) {
      const result = await scanRound([], { index: 0, count: 1 });
      if (!result) return;
      if (result.finished.pagesNeedingReview.length === 0)
        toast.success(roundsSummary([result.finished]));
      onExtracted(result.batch);
      return;
    }
    if (photos.length === 0) return;
    // A capture larger than one scan is read as several scans, in order.
    const rounds = splitIntoRounds(
      photos.map((photo) => photo.file),
      PAPER_SCAN_MAX_IMAGES,
    );
    const done: Array<{ batch: PaperScanBatchView; finished: FinishedRound }> =
      [];
    for (let index = 0; index < rounds.length; index++) {
      const result = await scanRound(rounds[index], {
        index,
        count: rounds.length,
      });
      if (!result) {
        // Scans already read stay saved; open the first and say what is left.
        if (done.length > 0) {
          const skipped = photos.length - index * PAPER_SCAN_MAX_IMAGES;
          toast.warning(
            `${roundPhotoRange(index, PAPER_SCAN_MAX_IMAGES, skipped)} were not read. Scan ${skipped === 1 ? "it" : "them"} again after reviewing.`,
          );
          onExtracted(done[0].batch);
        }
        return;
      }
      done.push(result);
    }
    const finished = done.map((round) => round.finished);
    if (
      done.length > 1 ||
      finished.every((round) => round.pagesNeedingReview.length === 0)
    )
      toast.success(roundsSummary(finished));
    onExtracted(done[0].batch);
  };

  if (existingBatch?.status === "extracting") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Reading the uploaded sheet</CardTitle>
          <CardDescription>
            The photos are safely uploaded. This page will open review as soon
            as extraction finishes.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" />
          Checking scan progress…
        </CardContent>
        <CardFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => window.location.reload()}
            disabled={!hydrated}
          >
            Refresh status
          </Button>
        </CardFooter>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {retryBatch ? "Retry saved scan" : "Photograph the sheets"}
        </CardTitle>
        <CardDescription>
          {retryBatch
            ? `${slot.label} · Your ${retryBatch.imageCount} uploaded photo${retryBatch.imageCount === 1 ? " is" : "s are"} saved. Retry reading them without uploading again.`
            : `${slot.label} · Lay each page flat, fill the frame, and avoid shadows. Add up to ${PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE} pages, then scan. Every ${PAPER_SCAN_MAX_IMAGES} pages are read and reviewed as one scan.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {pendingCleanup && (
          <Alert variant="destructive">
            <AlertDescription className="grid gap-3">
              <p>
                The scan failed and its uploaded photos still need to be
                released. Retry cleanup before leaving this page.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                disabled={cleanupBusy}
                onClick={retryOrphanCleanup}
              >
                {cleanupBusy ? "Retrying cleanup…" : "Retry cleanup"}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {retryBatch && (
          <Button
            type="button"
            variant="outline"
            disabled={controlsDisabled}
            onClick={onUseNewPhotos}
          >
            Start with new photos
          </Button>
        )}
        {!retryBatch && (
          <PaperScanCameraInput
            disabled={
              controlsDisabled ||
              photos.length >= PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE
            }
            onFiles={addFiles}
          />
        )}

        {photos.length > 0 && (
          <CapturePhotoGrid
            photos={photos}
            busy={controlsDisabled}
            roundSize={PAPER_SCAN_MAX_IMAGES}
            onRemove={removePhoto}
          />
        )}

        {busy && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner className="size-4" />
              {phase.kind === "compressing" &&
                `Preparing photo ${phase.index + 1} of ${phase.total}${phase.roundLabel}…`}
              {phase.kind === "uploading" &&
                `Uploading photo ${phase.index + 1} of ${phase.total}${phase.roundLabel}…`}
              {phase.kind === "scanning" &&
                `Reading the sheets${phase.roundLabel}. This takes about 20 seconds a page…`}
            </div>
            {(phase.kind === "compressing" || phase.kind === "uploading") && (
              <Progress
                aria-label="Upload progress"
                value={phase.total > 0 ? (phase.index / phase.total) * 100 : 0}
                className="h-1.5"
              />
            )}
          </div>
        )}
      </CardContent>
      <CardFooter className="flex flex-col gap-2 sm:flex-row sm:justify-between">
        <Button variant="ghost" onClick={onBack} disabled={controlsDisabled}>
          <ArrowLeft data-icon="inline-start" aria-hidden="true" />
          Change session
        </Button>
        <Button
          onClick={scan}
          disabled={
            controlsDisabled ||
            (!retryBatch && (pendingCleanup !== null || photos.length === 0))
          }
          className="w-full sm:w-auto"
        >
          <ScanText data-icon="inline-start" aria-hidden="true" />
          {retryBatch
            ? "Retry scan"
            : photos.length > 0
              ? `Scan ${photos.length} photo${photos.length === 1 ? "" : "s"}`
              : "Scan sheet"}
        </Button>
      </CardFooter>
    </Card>
  );
}
