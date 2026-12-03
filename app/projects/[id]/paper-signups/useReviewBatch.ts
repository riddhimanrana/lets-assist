"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  nextPaperCommitAttempt,
  readPaperCommitAttempt,
  storePaperCommitAttempt,
  type PaperCommitAttempt,
} from "@/lib/projects/paper-signup/commit-attempt";
import {
  hasPersistedAttendance,
  isFinalAttendanceRow,
} from "@/lib/projects/paper-signup/review-state";
import {
  sessionEndPatch,
  CLEAN_TIME_CONFIDENCE,
  triageReviewRow,
} from "@/lib/projects/paper-signup/review-triage";
import { rowLocation, type TriagedRow } from "./ReviewRows";
import {
  commitPaperScanBatch,
  getPaperScanImageUrls,
  updatePaperScanRow,
} from "./actions";
import { bulkUpdatePaperScanRows, type BulkRowUpdate } from "./bulk-actions";
import {
  addAttendanceReviewRow,
  loadAttendanceCandidates,
  loadAttendanceReview,
} from "./manual-actions";
import type {
  CommitSummary,
  PaperScanBatchView,
  PaperScanRowView,
} from "./PaperSignupsClient";

const BULK_CHUNK = 30;

export function hasExactSignup(row: PaperScanRowView) {
  return (
    Boolean(row.matchSignupId) &&
    row.matchReasons.some((reason) =>
      ["printed_roster", "exact_name", "exact_email"].includes(reason),
    )
  );
}

export function hasClearTimes(row: PaperScanRowView) {
  return [row.fieldConfidence.timeIn, row.fieldConfidence.timeOut].every(
    (confidence) => confidence !== null && confidence >= CLEAN_TIME_CONFIDENCE,
  );
}

export function plural(count: number, word = "line") {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function showPartialResult(
  result: { updated: number; total: number; error?: string },
  outcome: string,
  extra = "",
) {
  if (result.updated === 0 && result.error) {
    toast.error([result.error, extra].filter(Boolean).join(" "));
    return;
  }
  const count = `${result.updated} of ${result.total} ${outcome}.`;
  toast.warning(
    [count, result.error ?? "Review the remaining lines.", extra]
      .filter(Boolean)
      .join(" "),
  );
}

/** State and reviewed actions for one attendance batch under review. */
export function useReviewBatch({
  actorId,
  projectId,
  batch,
  initialRows,
  timezone,
  window,
  onCommitted,
}: {
  actorId: string;
  projectId: string;
  batch: PaperScanBatchView;
  initialRows: PaperScanRowView[];
  timezone: string;
  window: { startsAt: number; endsAt: number } | null;
  onCommitted: (summary: CommitSummary) => void;
}) {
  const [batchStatus, setBatchStatus] = useState(batch.status);
  const storageKey = `paper-attendance-save:${actorId}:${projectId}:${batch.id}`;
  const [recovery, setRecovery] = useState<PaperCommitAttempt | null>(null);
  useEffect(() => {
    setRecovery(readPaperCommitAttempt(storageKey));
  }, [storageKey]);
  const remember = (attempt: PaperCommitAttempt | null) => {
    storePaperCommitAttempt(storageKey, attempt);
    setRecovery(attempt);
  };
  const canEdit = batchStatus === "review" && !recovery;
  const [rows, setRows] = useState(initialRows);
  const [editing, setEditing] = useState<PaperScanRowView | null>(null);
  const [images, setImages] = useState<
    Array<{ imageId: string; sequence: number; url: string }>
  >([]);
  const [candidates, setCandidates] = useState<
    Array<{ id: string; name: string; email: string | null }>
  >([]);
  const matchedNames = useMemo(
    () => new Map(candidates.map(({ id, name }) => [id, name])),
    [candidates],
  );
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{
    label: string;
    done: number;
    total: number;
  } | null>(null);
  const [dialog, setDialog] = useState<"time-out" | null>(null);
  const [allowOverCapacity, setAllowOverCapacity] = useState(false);
  const [addKey, setAddKey] = useState(() => crypto.randomUUID());
  const [summary, setSummary] = useState<CommitSummary | null>(null);

  const triaged = useMemo<TriagedRow[]>(() => {
    const labels = new Map(
      rows.map((row) => [row.sheetRowNumber, rowLocation(row).line]),
    );
    return rows.map((row) => {
      const triage = triageReviewRow(
        row.outcome === "failed" ? { ...row, reviewAcknowledged: false } : row,
        window,
        (number) => labels.get(number) ?? `row ${number}`,
      );
      if (
        row.reviewAcknowledged &&
        !row.identityConfirmed &&
        triage.minutes !== null &&
        triage.bucket === "attention"
      ) {
        // An explicit visit correction supersedes the scan's time confidence.
        triage.issues = triage.issues.filter(
          (issue) => issue.code !== "unclear_time",
        );
      }
      // Stored OCR confidence describes the original scan. It cannot vouch for
      // a later manual edit, a fuzzy contact match or a time with no reading.
      if (triage.bucket === "clean") {
        if (row.reviewRevision > 0 || !window || !hasClearTimes(row)) {
          triage.issues.push({
            code: "unclear_time",
            label: "Check the visits before counting these hours.",
          });
        } else if (!hasExactSignup(row)) {
          triage.issues.push({
            code: "weak_match",
            label: "Check which signup belongs to this volunteer.",
          });
        }
        if (triage.issues.length) triage.bucket = "attention";
      }
      return { row, triage };
    });
  }, [rows, window]);
  const attention = triaged.filter(
    ({ triage }) =>
      triage.bucket === "attention" ||
      (triage.bucket === "clean" && triage.needsReason),
  );
  const clean = triaged.filter(
    ({ triage }) => triage.bucket === "clean" && !triage.needsReason,
  );
  const confirmed = triaged.filter(
    ({ triage }) => triage.bucket === "confirmed",
  );
  const ready = [...clean, ...confirmed];
  const missingTimeOut = triaged.filter(
    ({ row, triage }) =>
      (triage.bucket === "attention" || triage.bucket === "clean") &&
      !row.outcomeDetail &&
      sessionEndPatch(row, window) !== null,
  );
  const assumedCount = clean.filter(
    ({ row }) => row.hints?.meridiemAssumed,
  ).length;
  const newPeople = confirmed.some(
    ({ row }) => !row.matchSignupId && Boolean(row.email),
  );

  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
  });
  const sessionDay = window
    ? new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(
        window.startsAt,
      )
    : null;
  const sessionLabel = window
    ? `${clock.format(window.startsAt)} to ${clock.format(window.endsAt)}`
    : "the session";
  const endLabel = window ? clock.format(window.endsAt) : "";

  const load = async () => {
    const result = await loadAttendanceReview({
      projectId,
      batchId: batch.id,
    }).catch(() => ({
      error: "Could not refresh attendance. Try Refresh in Attendance details.",
    }));
    if ("error" in result) {
      toast.error(result.error);
      return null;
    }
    setBatchStatus(result.status);
    setRows(result.rows ?? []);
    return result;
  };
  const reload = async () => (await load())?.rows ?? null;
  useEffect(() => {
    let current = true;
    void loadAttendanceReview({ projectId, batchId: batch.id }).then(
      (result) => {
        if (current && result.status) {
          setRows(result.rows ?? []);
          setBatchStatus(result.status);
        }
      },
    );
    void getPaperScanImageUrls({ projectId, batchId: batch.id }).then(
      (result) => {
        if (current && "urls" in result) setImages(result.urls);
      },
    );
    void loadAttendanceCandidates({ projectId, batchId: batch.id }).then(
      (result) => {
        if (current && "candidates" in result)
          setCandidates(result.candidates ?? []);
      },
    );
    return () => {
      current = false;
    };
  }, [projectId, batch.id]);

  /** Count only acknowledged writes, including those made before a batch closed. */
  const runBulk = async (label: string, updates: BulkRowUpdate[]) => {
    setProgress({ label, done: 0, total: updates.length });
    let updated = 0;
    let error: string | undefined;
    try {
      for (let offset = 0; offset < updates.length; offset += BULK_CHUNK) {
        const result = await bulkUpdatePaperScanRows({
          projectId,
          batchId: batch.id,
          updates: updates.slice(offset, offset + BULK_CHUNK),
        });
        if ("updated" in result) updated += result.updated.length;
        if (result.error) {
          error = result.error;
          break;
        }
        setProgress({
          label,
          done: Math.min(offset + BULK_CHUNK, updates.length),
          total: updates.length,
        });
      }
    } catch {
      error =
        "The request was interrupted. Check the remaining lines before trying again.";
    } finally {
      setProgress(null);
    }
    return { updated, total: updates.length, error };
  };

  const answer = async (
    row: PaperScanRowView,
    patch: Parameters<typeof updatePaperScanRow>[0]["patch"],
  ) => {
    if (!canEdit || busy) return;
    setBusy(true);
    try {
      const result = await updatePaperScanRow({
        projectId,
        batchId: batch.id,
        rowId: row.id,
        patch: { ...patch, expectedRevision: row.reviewRevision },
      });
      if ("error" in result) toast.error(result.error);
      await reload();
    } catch {
      toast.error("Refresh to check whether your answer was recorded.");
    } finally {
      setBusy(false);
    }
  };

  const fillTimeOut = async () => {
    if (!canEdit || busy) return;
    setBusy(true);
    try {
      const result = await runBulk(
        "Setting times out",
        missingTimeOut.flatMap(({ row }) => {
          const patch = sessionEndPatch(row, window);
          return patch
            ? [
                {
                  rowId: row.id,
                  expectedRevision: row.reviewRevision,
                  attendanceIntervals: patch.attendanceIntervals,
                },
              ]
            : [];
        }),
      );
      setDialog(null);
      if (result.updated === result.total && !result.error) {
        toast.success(
          `${result.updated === 1 ? "1 time out" : `${result.updated} times out`} set to ${endLabel}.`,
        );
      } else {
        showPartialResult(result, `times out set to ${endLabel}`);
      }
      await reload();
    } catch {
      toast.error("Refresh to check the updated times.");
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    if (!canEdit || busy) return;
    setBusy(true);
    try {
      const result = await addAttendanceReviewRow({
        projectId,
        batchId: batch.id,
        requestId: addKey,
      });
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setAddKey(crypto.randomUUID());
      const next = await reload();
      setEditing(next?.find((row) => row.id === result.rowId) ?? null);
    } finally {
      setBusy(false);
    }
  };

  const skip = async (row: PaperScanRowView, skipRow: boolean) => {
    if (
      !canEdit ||
      busy ||
      isFinalAttendanceRow(row) ||
      hasPersistedAttendance(row)
    )
      return;
    setBusy(true);
    try {
      const result = await updatePaperScanRow({
        projectId,
        batchId: batch.id,
        rowId: row.id,
        patch: {
          decision: skipRow ? "exclude" : "include",
          expectedRevision: row.reviewRevision,
        },
      });
      if ("error" in result) toast.error(result.error);
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const prepareCommit = async (): Promise<PaperCommitAttempt | null> => {
    const revisions = new Map(
      confirmed.map(({ row }) => [row.id, row.reviewRevision]),
    );
    if (clean.length) {
      const result = await runBulk(
        "Checking attendance",
        clean.map(({ row }) => ({
          rowId: row.id,
          expectedRevision: row.reviewRevision,
          confirm: true,
        })),
      );
      if (result.error || result.updated !== result.total) {
        showPartialResult(result, "lines confirmed");
        await reload();
        return null;
      }
      for (const { row } of clean)
        revisions.set(row.id, row.reviewRevision + 1);
    }
    const fresh = await load();
    if (!fresh || fresh.status !== "review") return null;
    const selected = fresh.rows.filter(
      (row) =>
        row.outcome === "pending" &&
        revisions.get(row.id) === row.reviewRevision &&
        triageReviewRow(row, window).bucket === "confirmed",
    );
    if (selected.length !== revisions.size) {
      toast.warning(
        "Attendance changed. Check the updated review before saving.",
      );
      return null;
    }
    return nextPaperCommitAttempt(null, {
      projectId,
      batchId: batch.id,
      rows: selected,
      allowOverCapacity,
    });
  };

  const commit = async () => {
    if (busy || (!recovery && (!canEdit || ready.length === 0))) return;
    setBusy(true);
    let attempt = recovery;
    try {
      if (attempt) {
        const fresh = await load();
        if (!fresh) return;
        // Saving changes outcomes, but only edits advance review revisions.
        // Include saved rows so the RPC can return its original receipt.
        const ids = new Set(attempt.rowIds);
        const originalRows = fresh.rows.filter((row) => ids.has(row.id));
        if (
          nextPaperCommitAttempt(attempt, {
            projectId,
            batchId: batch.id,
            rows: originalRows,
            allowOverCapacity: attempt.allowOverCapacity,
          }) !== attempt
        ) {
          remember(null);
          toast.warning(
            "Attendance changed. Check the updated review before saving.",
          );
          return;
        }
      } else {
        attempt = await prepareCommit();
        if (!attempt) return;
        storePaperCommitAttempt(storageKey, attempt);
      }
      const result = await commitPaperScanBatch({
        projectId,
        batchId: batch.id,
        rowIds: attempt.rowIds,
        allowOverCapacity: attempt.allowOverCapacity,
        idempotencyKey: attempt.key,
      });
      if ("error" in result) {
        remember(result.uncertain ? attempt : null);
        toast.error(result.error);
        await reload();
        return;
      }
      attempt = null;
      remember(null);
      setSummary(result);
      const finished = await load();
      if (
        finished?.status === "committed" &&
        finished.rows.every(
          (row) =>
            isFinalAttendanceRow(row) ||
            // Saved without hours: no email or signup match yet. The server
            // has closed the batch; the entry is resolved later from Hours.
            row.outcome === "roster_only" ||
            row.decision === "exclude",
        ) &&
        result.failed.length === 0
      )
        onCommitted(result);
    } catch {
      if (attempt) {
        remember(attempt);
        toast.error("We couldn't confirm whether attendance was saved.");
      } else {
        toast.error("Refresh to check the latest attendance.");
      }
    } finally {
      setBusy(false);
    }
  };

  const unfinished = [...attention, ...clean, ...confirmed].map(
    ({ row }) => row,
  );

  return {
    canEdit,
    rows,
    setRows,
    editing,
    setEditing,
    images,
    matchedNames,
    busy,
    setBusy,
    progress,
    dialog,
    setDialog,
    allowOverCapacity,
    setAllowOverCapacity,
    summary,
    attention,
    ready,
    candidates,
    triaged,
    missingTimeOut,
    assumedCount,
    newPeople,
    sessionDay,
    sessionLabel,
    endLabel,
    reload,
    answer,
    fillTimeOut,
    add,
    skip,
    commit,
    recovery,
    batchStatus,
    unfinished,
  };
}
