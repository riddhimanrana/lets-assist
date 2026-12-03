"use client";

import { ReviewQuestion } from "./ReviewQuestion";
import { formatMinutes } from "@/lib/projects/paper-signup/review-triage";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import {
  describeAttendanceFailure,
  hasPersistedAttendance,
} from "@/lib/projects/paper-signup/review-state";
import { ReviewRowEditor } from "./ReviewRowEditor";
import { ReviewCombine } from "./ReviewCombine";
import { FillTimeOutDialog } from "./ReviewBulkDialogs";
import { ReviewRows, rowLocation } from "./ReviewRows";
import { plural, useReviewBatch } from "./useReviewBatch";
import type {
  CommitSummary,
  PaperScanBatchView,
  PaperScanRowView,
} from "./PaperSignupsClient";

interface Props {
  actorId: string;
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

const MAX_ROWS = 300;

export function ReviewTable({
  actorId,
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
    ready,
    candidates,
    triaged,
    batchStatus,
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
    unfinished,
  } = useReviewBatch({
    actorId,
    projectId,
    batch,
    initialRows,
    timezone,
    window,
    onCommitted,
  });

  const first = canEdit ? attention[0] : undefined;
  const people = (count: number) =>
    `${count} ${count === 1 ? "person" : "people"}`;
  const saved = triaged.filter(
    ({ triage }) => triage.bucket === "saved",
  ).length;
  const attendanceOnly = ready.filter(
    ({ row }) => !row.email && !row.matchSignupId,
  ).length;
  const minutes = ready.reduce(
    (sum, { row, triage }) =>
      row.email || row.matchSignupId ? sum + (triage.minutes ?? 0) : sum,
    0,
  );
  return (
    <div className="grid min-w-0 gap-4 pb-6">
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
            Saving eligible attendees also issues their certificates. Use the
            Hours correction action to change an existing award.
          </AlertDescription>
        </Alert>
      )}
      {batchStatus === "committed" && (
        <Alert>
          <AlertTitle>Saved attendance review</AlertTitle>
          <AlertDescription>
            This batch is closed. Start a new manual attendance review to add a
            missed volunteer or walk-in.
          </AlertDescription>
        </Alert>
      )}
      {summary && (
        <div role="status" className="rounded-lg border p-3 text-sm">
          <p>
            {people(summary.created + summary.updated + summary.rosterOnly)}{" "}
            saved in this step.
          </p>
          {summary.rosterOnly > 0 && (
            <p>{people(summary.rosterOnly)} recorded without hours.</p>
          )}
          {summary.certificatesIssued > 0 && (
            <p>{summary.certificatesIssued} certificates available.</p>
          )}
          {summary.notificationsQueued > 0 && (
            <p>{summary.notificationsQueued} notifications queued.</p>
          )}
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

      {recovery && (
        <section
          aria-label="Save recovery"
          className="grid justify-items-start gap-3 rounded-xl border bg-card p-4"
        >
          <p>Check the result of your last save.</p>
          <Button disabled={busy} onClick={commit}>
            {busy ? "Checking…" : "Recover save"}
          </Button>
        </section>
      )}
      {canEdit && (
        <section
          aria-label="Attendance review"
          className="grid gap-4 rounded-xl border bg-card p-4 sm:p-6"
        >
          {first && (
            <>
              <p className="text-muted-foreground text-sm" role="status">
                {people(attention.length)} to check
                {saved > 0 && ` · ${people(saved)} already saved`}
              </p>
              <ReviewQuestion
                key={`${first.row.id}-${first.row.reviewRevision}`}
                entry={first}
                busy={busy}
                timezone={timezone}
                window={window}
                candidates={candidates}
                sourceUrl={
                  images.find((image) => image.imageId === first.row.imageId)
                    ?.url
                }
                answer={answer}
                onEdit={() => setEditing(first.row)}
              />
            </>
          )}
          {ready.length > 0 && (
            <div className={first ? "grid gap-2 border-t pt-4" : "grid gap-3"}>
              <h3 className="font-semibold">
                {people(ready.length)} ready to save
              </h3>
              <p className="text-sm">
                {formatMinutes(minutes)} in volunteer hours
                {attendanceOnly > 0 &&
                  ` · ${people(attendanceOnly)} attendance only (no hours)`}
              </p>
              {assumedCount > 0 && (
                <p className="text-sm text-muted-foreground">
                  AM or PM was inferred from the session ({sessionLabel}) for{" "}
                  {plural(assumedCount)}.
                </p>
              )}
              {newPeople && (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={allowOverCapacity}
                    id="allow-over-capacity"
                    disabled={busy}
                    onCheckedChange={(checked) =>
                      setAllowOverCapacity(checked === true)
                    }
                  />
                  Allow reviewed walk-ins to exceed the scheduled volunteer
                  capacity
                </label>
              )}
              <Button
                className="w-full sm:w-fit"
                variant={first ? "outline" : "default"}
                disabled={busy || discarding}
                onClick={commit}
              >
                {busy && !progress
                  ? "Working…"
                  : `Save attendance for ${people(ready.length)}`}
              </Button>
            </div>
          )}
          {!first && !ready.length && (
            <p>
              {rows.length
                ? "No more attendance to save."
                : "Add the first person to this attendance sheet."}
            </p>
          )}
          {!rows.length && (
            <Button className="w-full sm:w-fit" disabled={busy} onClick={add}>
              Add missed row or walk-in
            </Button>
          )}
          {progress && (
            <div role="status">
              <p>
                {progress.label} · {progress.done} of {progress.total}
              </p>
              <Progress
                aria-label={progress.label}
                value={(100 * progress.done) / progress.total}
              />
            </div>
          )}
        </section>
      )}
      {!canEdit && !recovery && batchStatus !== "committed" && (
        <p role="status">Batch status: {batchStatus}</p>
      )}
      <details className="rounded-xl border" data-testid="attendance-details">
        <summary className="cursor-pointer px-4 py-3 font-medium">
          Attendance details
        </summary>
        <div className="grid gap-3 border-t p-3">
          <div className="flex flex-wrap gap-2">
            {rows.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={add}
                disabled={busy || !canEdit || rows.length >= MAX_ROWS}
              >
                Add missed row or walk-in
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void reload()}
            >
              Refresh
            </Button>
            <Button
              variant="ghost"
              size="sm"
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
          <ReviewRows
            rows={triaged}
            timezone={timezone}
            sessionDay={sessionDay}
            matchedNames={matchedNames}
            canEdit={canEdit}
            busy={busy}
            emptyMessage="No attendance rows yet."
            onReview={setEditing}
            onSkip={(row, skipRow) => void skip(row, skipRow)}
          />
          {canEdit && missingTimeOut.length > 0 && window && (
            <Alert variant="info">
              <AlertTitle>
                {missingTimeOut.length === 1
                  ? "1 person did not write a time out"
                  : `${missingTimeOut.length} people did not write a time out`}
              </AlertTitle>
              <AlertDescription className="grid justify-items-start gap-2">
                <p>
                  Hours cannot be counted without one. Fix them one at a time,
                  or end them all at {endLabel}, when the session finished.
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
        </div>
      </details>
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
