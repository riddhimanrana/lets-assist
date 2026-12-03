"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  hasPersistedAttendance,
  isCombinedAttendanceRow,
} from "@/lib/projects/paper-signup/review-state";
import {
  formatMinutes,
  type ReviewBucket,
  type RowTriage,
} from "@/lib/projects/paper-signup/review-triage";
import type { PaperScanRowView } from "./PaperSignupsClient";

export interface TriagedRow {
  row: PaperScanRowView;
  triage: RowTriage;
}

const BUCKET_BADGE: Record<
  ReviewBucket,
  { label: string; variant: "warning" | "info" | "success" | "neutral" }
> = {
  attention: { label: "Needs a look", variant: "warning" },
  clean: { label: "Looks right", variant: "info" },
  confirmed: { label: "Confirmed", variant: "success" },
  saved: { label: "Saved", variant: "neutral" },
  skipped: { label: "Skipped", variant: "neutral" },
};

function badgeFor({ row, triage }: TriagedRow) {
  if (isCombinedAttendanceRow(row))
    return { label: "Combined", variant: "neutral" as const };
  if (triage.bucket === "clean" && triage.needsReason)
    return BUCKET_BADGE.attention;
  if (row.outcome === "roster_only")
    return { label: "Saved without hours", variant: "neutral" as const };
  if (row.outcomeDetail === "reconciled_existing_attendance")
    return { label: "Already recorded", variant: "neutral" as const };
  return BUCKET_BADGE[triage.bucket];
}

/** Where the line sits on the paper, so it can be found on the photo. */
export function rowLocation(row: PaperScanRowView) {
  const line = row.hints?.printedRowNumber;
  const photo = row.hints?.photoNumber;
  return {
    line: line ? `#${line}` : `Row ${row.sheetRowNumber}`,
    photo: photo ? `Photo ${photo}` : null,
  };
}

export function ReviewRows({
  rows,
  timezone,
  sessionDay,
  matchedNames,
  canEdit,
  busy,
  emptyMessage,
  onReview,
  onSkip,
}: {
  rows: TriagedRow[];
  timezone: string;
  /** Local calendar date of the session, to keep same-day times short. */
  sessionDay: string | null;
  matchedNames: Map<string, string>;
  canEdit: boolean;
  busy: boolean;
  emptyMessage: string;
  onReview: (row: PaperScanRowView) => void;
  onSkip: (row: PaperScanRowView, skip: boolean) => void;
}) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone });
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
  });
  const dated = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const time = (iso: string | null) => {
    if (!iso) return null;
    const date = new Date(iso);
    if (!Number.isFinite(date.getTime())) return null;
    return sessionDay && day.format(date) === sessionDay
      ? clock.format(date)
      : dated.format(date);
  };

  if (rows.length === 0)
    return (
      <Empty className="rounded-xl border">
        <EmptyHeader>
          <EmptyTitle>Nothing here</EmptyTitle>
          <EmptyDescription>{emptyMessage}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );

  return (
    <ul
      className="divide-border bg-card divide-y rounded-xl border"
      aria-label="Attendance lines"
    >
      {rows.map((entry) => {
        const { row, triage } = entry;
        const location = rowLocation(row);
        const badge = badgeFor(entry);
        const matched = row.matchSignupId
          ? matchedNames.get(row.matchSignupId)
          : undefined;
        const locked =
          triage.bucket === "saved" && row.outcome !== "roster_only";
        const skipped = triage.bucket === "skipped";
        const identity =
          row.hints?.printedRoster ||
          row.matchReasons.includes("printed_roster")
            ? "On the printed list"
            : row.matchSignupId
              ? `Signed up${matched && matched !== row.name ? ` as ${matched}` : ""}`
              : row.email
                ? `Walk-in · ${row.email}`
                : "Walk-in · no email";
        return (
          <li
            key={row.id}
            data-bucket={triage.bucket}
            className="grid gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[4.5rem_minmax(0,1.2fr)_minmax(0,1.5fr)_auto] sm:items-center"
          >
            <div className="text-muted-foreground flex items-baseline gap-2 text-sm tabular-nums sm:block">
              <span className="text-foreground font-medium">
                {location.line}
              </span>
              {location.photo && (
                <span className="text-xs sm:block">{location.photo}</span>
              )}
            </div>
            <div className="min-w-0">
              <h3 className="truncate font-medium">
                {row.name || "Name not read"}
              </h3>
              <p className="text-muted-foreground truncate text-sm">
                {identity}
              </p>
            </div>
            <div className="min-w-0 text-sm">
              {row.attendanceIntervals.map((interval, index) => (
                <p key={index} className="tabular-nums">
                  {time(interval.checkIn) ?? (
                    <span className="text-warning font-medium">No time in</span>
                  )}
                  {" – "}
                  {time(interval.checkOut) ?? (
                    <span className="text-warning font-medium">
                      No time out
                    </span>
                  )}
                  {index === row.attendanceIntervals.length - 1 &&
                    triage.minutes !== null && (
                      <span className="text-muted-foreground">
                        {" · "}
                        {formatMinutes(triage.minutes)}
                      </span>
                    )}
                </p>
              ))}
              {triage.issues.map((issue) => (
                <p key={issue.code} className="text-muted-foreground">
                  {issue.label}
                </p>
              ))}
              {triage.bucket === "clean" && triage.needsReason && (
                <p className="text-muted-foreground">
                  Choose how to count time outside the session.
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <Badge variant={badge.variant}>{badge.label}</Badge>
              {skipped && !isCombinedAttendanceRow(row) && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || !canEdit}
                  onClick={() => onSkip(row, false)}
                  aria-label={`Restore ${location.line}`}
                >
                  Restore
                </Button>
              )}
              {!skipped && !locked && (
                <>
                  {triage.bucket === "attention" &&
                    !hasPersistedAttendance(row) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy || !canEdit}
                        onClick={() => onSkip(row, true)}
                        aria-label={`Skip ${location.line}`}
                      >
                        Skip
                      </Button>
                    )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || !canEdit}
                    onClick={() => onReview(row)}
                    aria-label={`Review ${location.line}, ${row.name || "name not read"}`}
                  >
                    {triage.bucket === "attention" ? "Review" : "Edit"}
                  </Button>
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
