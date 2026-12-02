"use client";

import { StatStrip } from "@/components/layout/SettingsSection";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import {
  SegmentedControl,
  SegmentedItem,
} from "@/components/ui/segmented-control";
import {
  describeAttendanceFailure,
  hasPersistedAttendance,
} from "@/lib/projects/paper-signup/review-state";
import { ReviewRowEditor } from "./ReviewRowEditor";
import { ReviewCombine } from "./ReviewCombine";
import { ConfirmCleanDialog, FillTimeOutDialog } from "./ReviewBulkDialogs";
import { ReviewRows, rowLocation } from "./ReviewRows";
import { plural, useReviewBatch, type ReviewFilter } from "./useReviewBatch";
import type {
  CommitSummary,
  PaperScanBatchView,
  PaperScanRowView,
} from "./PaperSignupsClient";

interface Props {
  projectId: string;
  batch: PaperScanBatchView;
  initialRows: PaperScanRowView[];
  timezone: string;
  window: { startsAt: number; endsAt: number } | null;
  sessionPublished: boolean;
  discarding: boolean;
  onDiscard: () => void;
  onCommitted: (summary: CommitSummary) => void;
}

const FILTERS: Array<{ id: ReviewFilter; label: string; empty: string }> = [
  {
    id: "attention",
    label: "Needs a look",
    empty: "No lines need a closer look.",
  },
  {
    id: "clean",
    label: "Looks right",
    empty: "No lines are waiting to be confirmed.",
  },
  {
    id: "confirmed",
    label: "Confirmed",
    empty: "Confirmed lines appear here until you save them.",
  },
  { id: "saved", label: "Saved", empty: "Nothing has been saved yet." },
  { id: "skipped", label: "Skipped", empty: "No lines were skipped." },
  { id: "all", label: "All", empty: "No attendance lines yet." },
];
const MAX_ROWS = 300;

export function ReviewTable({
  projectId,
  batch,
  initialRows,
  timezone,
  window,
  sessionPublished,
  discarding,
  onDiscard,
  onCommitted,
}: Props) {
  const {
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
  } = useReviewBatch({
    projectId,
    batch,
    initialRows,
    timezone,
    window,
    onCommitted,
  });

  return (
    <div className="grid gap-4 pb-6">
      <StatStrip
        items={[
          { label: "Lines read", value: rows.length - skipped.length },
          {
            label: "Look right",
            value: clean.length,
            helper: clean.length > 0 ? "Waiting for you to confirm" : undefined,
          },
          { label: "Need a look", value: attention.length },
          { label: "Confirmed", value: confirmed.length },
          { label: "Saved", value: saved.length },
        ]}
      />

      {!!batch.pagesNeedingReview?.length && (
        <Alert variant="warning">
          <AlertTitle>
            Check {batch.pagesNeedingReview.length === 1 ? "photo" : "photos"}{" "}
            {batch.pagesNeedingReview.join(", ")}
          </AlertTitle>
          <AlertDescription>
            Some attendance on the flagged pages may be missing or unclear.
            Compare the review with the original sheet
            {canEdit ? " and add any missed rows before saving." : "."}
          </AlertDescription>
        </Alert>
      )}
      {sessionPublished && (
        <Alert variant="warning">
          <AlertTitle>This session&apos;s hours are published</AlertTitle>
          <AlertDescription>
            New reviewed attendees receive certificates when saved. Use the
            Hours correction action to change an existing award.
          </AlertDescription>
        </Alert>
      )}
      {!canEdit && (
        <Alert>
          <AlertTitle>Saved attendance review</AlertTitle>
          <AlertDescription>
            This batch is closed. Start a new manual attendance review to add a
            missed volunteer or walk-in.
          </AlertDescription>
        </Alert>
      )}
      {canEdit && missingTimeOut.length > 0 && window && (
        <Alert variant="info">
          <AlertTitle>
            {missingTimeOut.length === 1
              ? "1 person did not write a time out"
              : `${missingTimeOut.length} people did not write a time out`}
          </AlertTitle>
          <AlertDescription className="grid justify-items-start gap-2">
            <p>
              Hours cannot be counted without one. Fix them one at a time, or
              end them all at {endLabel}, when the session finished.
            </p>
            <div>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => setDialog("time-out")}
              >
                {missingTimeOut.length === 1
                  ? `Set the missing time out to ${endLabel}`
                  : `Set ${missingTimeOut.length} missing times out to ${endLabel}`}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      {summary && (
        <div role="status" className="rounded-lg border p-3 text-sm">
          <p>
            {summary.created + summary.updated} attendance records saved;{" "}
            {summary.rosterOnly} uncredited roster entries saved;{" "}
            {summary.certificatesIssued} certificates available.
          </p>
          <p>
            {summary.notificationsQueued} notifications queued. Queued does not
            mean delivered.
          </p>
          {!!summary.reconciled && (
            <p>
              {summary.reconciled} saved roster entries matched to existing
              attendance. No additional hours awarded.
            </p>
          )}
          {summary.failed.map((failure) => {
            const failedRow = rows.find((row) => row.id === failure.rowId);
            return (
              <p key={failure.rowId} className="text-destructive">
                {failedRow ? rowLocation(failedRow).line : "A line"}:{" "}
                {describeAttendanceFailure(failure.detail)}
              </p>
            );
          })}
          {summary.certificateErrors.map((error) => (
            <p key={error} className="text-destructive">
              {error}
            </p>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl aria-label="Filter attendance lines">
          {FILTERS.filter(
            ({ id }) => countFor(id) > 0 || id === filter || id === "all",
          ).map(({ id, label }) => (
            <SegmentedItem
              key={id}
              active={filter === id}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
              <span className="text-muted-foreground tabular-nums">
                {countFor(id)}
              </span>
            </SegmentedItem>
          ))}
        </SegmentedControl>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={add}
            disabled={busy || !canEdit || rows.length >= MAX_ROWS}
          >
            Add missed row or walk-in
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void reload()}
          >
            Refresh
          </Button>
        </div>
      </div>

      <ReviewRows
        rows={visible}
        timezone={timezone}
        sessionDay={sessionDay}
        matchedNames={matchedNames}
        canEdit={canEdit}
        busy={busy}
        emptyMessage={
          rows.length === 0
            ? "No attendance rows yet. Add a volunteer manually, or scan a completed sheet."
            : (FILTERS.find(({ id }) => id === filter)?.empty ?? "")
        }
        onReview={setEditing}
        onSkip={(row, skipRow) => void skip(row, skipRow)}
      />

      {images.length > 0 && (
        <details className="rounded-lg border">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
            Photos of the sheets ({images.length})
          </summary>
          <div className="flex gap-3 overflow-x-auto border-t p-3">
            {images.map((image) => (
              <a
                key={image.imageId}
                href={image.url}
                target="_blank"
                rel="noreferrer"
                className="w-40 shrink-0"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image.url}
                  alt={`Source sheet page ${image.sequence + 1}`}
                  className="h-28 w-full rounded border object-contain"
                />
                <span className="text-sm underline">
                  Photo {image.sequence + 1}
                </span>
              </a>
            ))}
          </div>
        </details>
      )}
      {canEdit && unfinished.length > 1 && (
        <ReviewCombine
          projectId={projectId}
          batchId={batch.id}
          rows={unfinished}
          busy={busy}
          onBusyChange={setBusy}
          onCombined={async (targetId) => {
            const next = await reload();
            setEditing(next?.find((row) => row.id === targetId) ?? null);
          }}
        />
      )}

      <div className="bg-background sticky bottom-0 grid gap-3 rounded-lg border p-3 shadow-md sm:p-4">
        {progress ? (
          <div className="grid gap-2" role="status">
            <p className="text-sm">
              {progress.label} {progress.done} of {plural(progress.total)}…
            </p>
            <Progress
              aria-label={progress.label}
              value={(progress.done / Math.max(progress.total, 1)) * 100}
              className="h-1.5"
            />
          </div>
        ) : (
          <p className="text-sm max-sm:sr-only" role="status">
            {confirmed.length > 0
              ? `${plural(confirmed.length)} confirmed and ready to save.`
              : clean.length > 0
                ? `${plural(clean.length)} ${clean.length === 1 ? "looks right. Confirm it" : "look right. Confirm them"}, then save.`
                : "Review a line to confirm it, then save."}
            {attention.length > 0 &&
              ` ${plural(attention.length)} still ${attention.length === 1 ? "needs" : "need"} a look and can be saved later.`}
          </p>
        )}
        {canEdit && newPeople && (
          <label
            htmlFor="allow-over-capacity"
            className="text-muted-foreground flex items-center gap-2 text-sm"
          >
            <Checkbox
              id="allow-over-capacity"
              checked={allowOverCapacity}
              onCheckedChange={(checked) =>
                setAllowOverCapacity(checked === true)
              }
            />
            Allow reviewed walk-ins to exceed the scheduled volunteer capacity
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          {clean.length > 0 ? (
            <>
              <Button
                disabled={busy || !canEdit}
                onClick={() => setDialog("confirm")}
              >
                Confirm {plural(clean.length)} that{" "}
                {clean.length === 1 ? "looks" : "look"} right
              </Button>
              {confirmed.length > 0 && (
                <Button
                  variant="outline"
                  disabled={busy || !canEdit}
                  onClick={commit}
                >
                  Save {plural(confirmed.length, "confirmed line")}
                </Button>
              )}
            </>
          ) : (
            <Button
              onClick={commit}
              disabled={busy || !canEdit || confirmed.length === 0}
            >
              {busy && !progress
                ? "Saving…"
                : `Save ${plural(confirmed.length, "confirmed line")}`}
            </Button>
          )}
          <Button
            variant="ghost"
            disabled={
              busy ||
              !canEdit ||
              discarding ||
              rows.some(hasPersistedAttendance)
            }
            onClick={onDiscard}
          >
            Discard draft
          </Button>
        </div>
      </div>

      <ConfirmCleanDialog
        key={`confirm-${clean.length}`}
        open={dialog === "confirm"}
        count={clean.length}
        outsideCount={clean.filter(({ triage }) => triage.needsReason).length}
        sessionLabel={sessionLabel}
        assumedCount={assumedCount}
        busy={busy}
        onCancel={() => setDialog(null)}
        onConfirm={(choice) => void confirmClean(choice)}
      />
      <FillTimeOutDialog
        open={dialog === "time-out"}
        count={missingTimeOut.length}
        endLabel={endLabel}
        busy={busy}
        onCancel={() => setDialog(null)}
        onConfirm={() => void fillTimeOut()}
      />
      {editing && (
        <ReviewRowEditor
          projectId={projectId}
          batchId={batch.id}
          row={editing}
          timezone={timezone}
          window={window}
          sourceUrl={
            images.find((image) => image.imageId === editing.imageId)?.url
          }
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            setRows((current) =>
              current.map((row) => (row.id === updated.id ? updated : row)),
            );
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
