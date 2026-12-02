"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  nextPaperCommitAttempt,
  type PaperCommitAttempt,
} from "@/lib/projects/paper-signup/commit-attempt";
import {
  hasPersistedAttendance,
  isFinalAttendanceRow,
} from "@/lib/projects/paper-signup/review-state";
import {
  sessionEndPatch,
  sessionTrimPatch,
  triageReviewRow,
  type ReviewBucket,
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

export type ReviewFilter = ReviewBucket | "all";
const BULK_CHUNK = 30;

/** How lines with time outside the session are confirmed. */
export type OutsideTimeChoice =
  { kind: "reason"; reason: string } | { kind: "trim" };

export function plural(count: number, word = "line") {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** State and reviewed actions for one attendance batch under review. */
export function useReviewBatch({
  projectId,
  batch,
  initialRows,
  timezone,
  window,
  onCommitted,
}: {
  projectId: string;
  batch: PaperScanBatchView;
  initialRows: PaperScanRowView[];
  timezone: string;
  window: { startsAt: number; endsAt: number } | null;
  onCommitted: (summary: CommitSummary) => void;
}) {
  const [batchStatus, setBatchStatus] = useState(batch.status);
  const canEdit = batchStatus === "review";
  const [rows, setRows] = useState(initialRows);
  const [editing, setEditing] = useState<PaperScanRowView | null>(null);
  const [images, setImages] = useState<
    Array<{ imageId: string; sequence: number; url: string }>
  >([]);
  const [matchedNames, setMatchedNames] = useState(
    () => new Map<string, string>(),
  );
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{
    label: string;
    done: number;
    total: number;
  } | null>(null);
  const [dialog, setDialog] = useState<"confirm" | "time-out" | null>(null);
  const [allowOverCapacity, setAllowOverCapacity] = useState(false);
  const commitAttempt = useRef<PaperCommitAttempt | null>(null);
  const [addKey, setAddKey] = useState(() => crypto.randomUUID());
  const [summary, setSummary] = useState<CommitSummary | null>(null);

  const triaged = useMemo<TriagedRow[]>(() => {
    const labels = new Map(
      rows.map((row) => [row.sheetRowNumber, rowLocation(row).line]),
    );
    return rows.map((row) => ({
      row,
      triage: triageReviewRow(
        row,
        window,
        (number) => labels.get(number) ?? `row ${number}`,
      ),
    }));
  }, [rows, window]);
  const inBucket = (bucket: ReviewBucket) =>
    triaged.filter((entry) => entry.triage.bucket === bucket);
  const attention = inBucket("attention");
  const clean = inBucket("clean");
  const confirmed = inBucket("confirmed");
  const saved = inBucket("saved");
  const skipped = inBucket("skipped");
  const [filter, setFilter] = useState<ReviewFilter>(() => {
    const first = initialRows.map((row) => triageReviewRow(row, window).bucket);
    return first.includes("attention")
      ? "attention"
      : first.includes("clean")
        ? "clean"
        : "all";
  });
  const missingTimeOut = triaged.filter(
    ({ row, triage }) =>
      (triage.bucket === "attention" || triage.bucket === "clean") &&
      sessionEndPatch(row, window) !== null,
  );
  const assumedCount = clean.filter(
    ({ row }) => row.hints?.meridiemAssumed,
  ).length;
  const newPeople = [...clean, ...confirmed].some(
    ({ row }) => !row.matchSignupId,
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

  const reload = async () => {
    const result = await loadAttendanceReview({ projectId, batchId: batch.id });
    if ("error" in result) {
      toast.error(result.error);
      return null;
    }
    setBatchStatus(result.status);
    setRows(result.rows ?? []);
    return result.rows ?? [];
  };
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
          setMatchedNames(
            new Map(
              (result.candidates ?? []).map((candidate) => [
                candidate.id,
                candidate.name,
              ]),
            ),
          );
      },
    );
    return () => {
      current = false;
    };
  }, [projectId, batch.id]);

  /** Send reviewed changes a few lines at a time so progress stays visible. */
  const runBulk = async (label: string, updates: BulkRowUpdate[]) => {
    if (!canEdit || busy || updates.length === 0) return false;
    setBusy(true);
    setProgress({ label, done: 0, total: updates.length });
    let done = 0;
    let unsaved = 0;
    try {
      for (let offset = 0; offset < updates.length; offset += BULK_CHUNK) {
        const result = await bulkUpdatePaperScanRows({
          projectId,
          batchId: batch.id,
          updates: updates.slice(offset, offset + BULK_CHUNK),
        });
        if ("error" in result) {
          toast.error(result.error);
          return false;
        }
        done += result.updated.length;
        unsaved += result.conflicts.length + result.failed.length;
        setProgress({
          label,
          done: Math.min(offset + BULK_CHUNK, updates.length),
          total: updates.length,
        });
      }
      if (unsaved > 0)
        toast.warning(
          `${plural(unsaved)} changed in another window or could not be updated. They are still waiting for you.`,
        );
      return done > 0;
    } catch {
      toast.error("Some lines may not have been updated. Check the list.");
      return false;
    } finally {
      await reload();
      setProgress(null);
      setBusy(false);
    }
  };

  /**
   * Confirms every clean line. Lines with time outside the session either
   * keep their written times with a reason on record, or are trimmed to the
   * scheduled session so no one is credited beyond it.
   */
  const confirmClean = async (choice: OutsideTimeChoice) => {
    const updates: BulkRowUpdate[] = [];
    let leftOut = 0;
    for (const { row, triage } of clean) {
      const base = {
        rowId: row.id,
        expectedRevision: row.reviewRevision,
        confirm: true,
      };
      if (!triage.needsReason) updates.push(base);
      else if (choice.kind === "reason")
        updates.push({ ...base, timeExceptionReason: choice.reason });
      else {
        const patch = sessionTrimPatch(row, window);
        if (patch)
          updates.push({
            ...base,
            attendanceIntervals: patch.attendanceIntervals,
          });
        else leftOut++;
      }
    }
    const ok = await runBulk("Confirming", updates);
    setDialog(null);
    if (ok) {
      toast.success(
        `${plural(updates.length)} confirmed. Save them when you are ready.${
          leftOut > 0
            ? ` ${plural(leftOut)} had no time inside the session and ${leftOut === 1 ? "still needs" : "still need"} a look.`
            : ""
        }`,
      );
      setFilter(
        leftOut > 0
          ? "clean"
          : attention.length > 0
            ? "attention"
            : "confirmed",
      );
    }
  };

  const fillTimeOut = async () => {
    const count = missingTimeOut.length;
    const ok = await runBulk(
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
    if (ok)
      toast.success(
        `${count === 1 ? "1 time out" : `${count} times out`} set to ${endLabel}.`,
      );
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
    if (isFinalAttendanceRow(row) || hasPersistedAttendance(row)) return;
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

  const commit = async () => {
    if (!canEdit || busy || confirmed.length === 0) return;
    setBusy(true);
    try {
      const attempt = nextPaperCommitAttempt(commitAttempt.current, {
        projectId,
        batchId: batch.id,
        rows: confirmed.map(({ row }) => row),
        allowOverCapacity,
      });
      commitAttempt.current = attempt;
      const result = await commitPaperScanBatch({
        projectId,
        batchId: batch.id,
        rowIds: attempt.rowIds,
        allowOverCapacity,
        idempotencyKey: attempt.key,
      });
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setSummary(result);
      commitAttempt.current = null;
      const next = await reload();
      if (
        next &&
        next.every(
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
      else setFilter(result.failed.length > 0 ? "attention" : "saved");
    } catch {
      toast.error(
        "We couldn't confirm whether attendance was saved. Refresh before retrying.",
      );
    } finally {
      setBusy(false);
    }
  };

  const visible =
    filter === "all"
      ? triaged
      : triaged.filter((entry) => entry.triage.bucket === filter);
  const countFor = (id: ReviewFilter) =>
    id === "all"
      ? triaged.length
      : triaged.filter((entry) => entry.triage.bucket === id).length;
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
    clean,
    confirmed,
    saved,
    skipped,
    filter,
    setFilter,
    missingTimeOut,
    assumedCount,
    newPeople,
    sessionDay,
    sessionLabel,
    endLabel,
    reload,
    confirmClean,
    fillTimeOut,
    add,
    skip,
    commit,
    visible,
    countFor,
    unfinished,
  };
}
