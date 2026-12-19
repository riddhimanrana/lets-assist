"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { certificateOf, minutesLabel } from "./useHoursAttendance";
import {
  visitLines,
  type HoursRosterRow,
  type HoursRowBucket,
  type VisitTimeFormatter,
} from "./hours-roster";
import type { HoursEdits } from "./useHoursEdits";
import type { HoursPublishing } from "./useHoursPublishing";

const BUCKET_BADGE: Record<
  HoursRowBucket,
  { label: string; variant: "warning" | "info" | "success" | "neutral" }
> = {
  review: { label: "Needs review", variant: "warning" },
  ready: { label: "Ready", variant: "info" },
  awarded: { label: "Awarded", variant: "success" },
  paper: { label: "Saved without hours", variant: "neutral" },
};

// One template for the header and every row, so the columns line up.
const COLUMNS =
  "lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.3fr)_4.5rem_7rem_16rem]";

function Visits({
  row,
  format,
}: {
  row: HoursRosterRow;
  format: VisitTimeFormatter;
}) {
  const lines = visitLines(row.intervals, format);
  return (
    <div className="min-w-0 text-sm tabular-nums">
      {lines.length === 0 && (
        <p className="text-warning font-medium">No times recorded</p>
      )}
      {lines.map((line, index) => (
        <p key={index}>
          {line.label && (
            <span className="text-muted-foreground">{line.label} </span>
          )}
          {line.start ?? (
            <span className="text-warning font-medium">No sign-in</span>
          )}
          {" – "}
          {line.end ?? (
            <span className="text-warning font-medium">No sign-out</span>
          )}
        </p>
      ))}
      {lines.length > 0 && row.issue && (
        <p className="text-muted-foreground">{row.issue}</p>
      )}
    </div>
  );
}

export function HoursRosterHeader() {
  return (
    <div
      aria-hidden="true"
      className={`text-muted-foreground hidden gap-x-4 border-b px-4 py-2 text-xs font-medium lg:grid ${COLUMNS}`}
    >
      <span>Volunteer</span>
      <span>Visits</span>
      <span>Hours</span>
      <span>Status</span>
      <span />
    </div>
  );
}

export function HoursRosterRows({
  projectId,
  rows,
  format,
  disabled,
  edits,
  publishing,
}: {
  projectId: string;
  rows: HoursRosterRow[];
  format: VisitTimeFormatter;
  disabled: boolean;
  edits: HoursEdits;
  publishing: HoursPublishing;
}) {
  return (
    <ul className="divide-border divide-y" aria-label="Volunteers">
      {rows.map((row) => {
        const signup = "signup" in row ? row.signup : null;
        const certificate = signup && certificateOf(signup);
        const badge = BUCKET_BADGE[row.bucket];
        return (
          <li
            key={row.id}
            data-bucket={row.bucket}
            className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 px-4 py-3 lg:items-center ${COLUMNS}`}
          >
            <div className="col-start-1 row-start-1 min-w-0">
              <p className="truncate font-medium">{row.name}</p>
              <p className="text-muted-foreground truncate text-sm">
                {row.email || "No email"}
                {signup?.user_id ? "" : " · Guest"}
              </p>
            </div>
            <div className="col-start-2 row-start-1 justify-self-end lg:col-start-4 lg:justify-self-start">
              <Badge variant={badge.variant}>{badge.label}</Badge>
            </div>
            <div className="col-start-1 row-start-2 lg:col-start-2 lg:row-start-1">
              <Visits row={row} format={format} />
            </div>
            <p className="col-start-2 row-start-2 text-right text-sm font-medium tabular-nums lg:col-start-3 lg:row-start-1 lg:text-left">
              {row.minutes === null ? (
                <span className="text-muted-foreground font-normal">–</span>
              ) : (
                minutesLabel(row.minutes)
              )}
            </p>
            <div className="col-span-2 row-start-3 flex flex-wrap items-center gap-2 lg:col-span-1 lg:col-start-5 lg:row-start-1 lg:justify-end">
              {certificate && (
                <Link
                  href={`/certificates/${certificate.id}`}
                  className={buttonVariants({ variant: "ghost", size: "sm" })}
                >
                  View certificate
                </Link>
              )}
              {certificate?.canResendCorrection && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => void publishing.sendCorrection(certificate)}
                >
                  Send updated certificate
                </Button>
              )}
              {signup && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => edits.open(signup)}
                >
                  {certificate ? "Correct hours" : "Edit visits"}
                </Button>
              )}
              {"batchId" in row && row.batchId && (
                <Link
                  className="text-primary text-sm underline underline-offset-4"
                  href={`/projects/${projectId}/paper-signups?batch=${encodeURIComponent(row.batchId)}`}
                >
                  Open paper sheet
                </Link>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
