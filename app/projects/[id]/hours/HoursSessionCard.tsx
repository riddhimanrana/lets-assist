"use client";

import { useId, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  SegmentedControl,
  SegmentedItem,
} from "@/components/ui/segmented-control";
import { Spinner } from "@/components/ui/spinner";
import {
  HOURS_PAGE_STEP,
  HOURS_ROW_FILTERS,
  buildHoursRoster,
  countHoursRows,
  createVisitTimeFormatter,
  filterHoursRows,
  pageHoursRows,
  type HoursRowFilter,
} from "./hours-roster";
import { HoursRosterHeader, HoursRosterRows } from "./HoursRoster";
import { certificateOf, minutesLabel } from "./useHoursAttendance";
import type { HoursEdits } from "./useHoursEdits";
import type { HoursPublishing } from "./useHoursPublishing";
import type { HoursSession } from "./useHoursSessions";

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

function SessionStatusBadge({ session }: { session: HoursSession }) {
  if (session.published) return <Badge variant="success">Published</Badge>;
  if (session.status === "upcoming")
    return <Badge variant="info">Upcoming</Badge>;
  if (session.status === "in-progress")
    return <Badge variant="warning">In progress</Badge>;
  if (session.status === "invalid")
    return <Badge variant="warning">Schedule needs review</Badge>;
  return <Badge variant="neutral">Not published</Badge>;
}

/** "190 volunteers · 60 need review · 130 certificates issued · 372h 25m awarded" */
export function sessionSummary(session: HoursSession) {
  const { summary } = session;
  const review = session.pendingCount - session.readyCount;
  const issued = session.attendees.filter(certificateOf).length;
  const parts = [
    plural(
      session.attendees.length + session.paperCount,
      "volunteer",
      "volunteers",
    ),
  ];
  if (review > 0) parts.push(`${review} need review`);
  if (session.readyCount > 0) {
    parts.push(
      `${session.readyCount} ready · ${minutesLabel(summary.recordedMinutes)} recorded`,
    );
  }
  if (issued > 0 || session.published) {
    parts.push(plural(issued, "certificate issued", "certificates issued"));
    parts.push(`${minutesLabel(summary.awardedMinutes)} awarded`);
  }
  return parts.join(" · ");
}

function sessionNote(session: HoursSession) {
  if (session.published)
    return "Correcting hours updates the existing certificate. Eligible signups receive hours when late attendance is recorded.";
  if (session.status === "completed") return null;
  return session.window
    ? "Hours can be published after this session ends."
    : "This session needs a valid schedule before hours can be published.";
}

const EMPTY_FILTER: Record<HoursRowFilter, string> = {
  all: "No volunteers match this search.",
  review: "No one needs review.",
  ready: "No one is waiting to be published.",
  awarded: "No hours awarded yet.",
  paper: "No paper attendees match this search.",
};

export function HoursSessionCard({
  projectId,
  session,
  timezone,
  searchTerm,
  disabled,
  edits,
  publishing,
}: {
  projectId: string;
  session: HoursSession;
  timezone: string;
  searchTerm: string;
  disabled: boolean;
  edits: HoursEdits;
  publishing: HoursPublishing;
}) {
  const [selectedFilter, setFilter] = useState<HoursRowFilter>("all");
  const filter =
    selectedFilter === "paper" && session.paperCount === 0
      ? "all"
      : selectedFilter;
  const pageKey = `${filter}\u0000${searchTerm.trim()}`;
  const [paging, setPaging] = useState({ key: pageKey, limit: 0 });
  const limit = paging.key === pageKey ? paging.limit : 0;
  const format = useMemo(
    () => createVisitTimeFormatter(timezone, session.window?.startsAt ?? null),
    [timezone, session.window?.startsAt],
  );
  const roster = useMemo(
    () =>
      buildHoursRoster(
        session.visibleAttendees,
        session.window,
        session.visiblePaperEntries,
      ),
    [session.visibleAttendees, session.window, session.visiblePaperEntries],
  );
  const counts = countHoursRows(roster);
  const page = pageHoursRows(filterHoursRows(roster, filter), limit);
  const canPublish =
    !session.published &&
    session.status === "completed" &&
    session.readyCount > 0;
  const note = sessionNote(session);
  // Session ids can be role names with spaces, so they cannot be element ids.
  const headingId = useId();

  return (
    <section className="grid gap-3" aria-labelledby={headingId}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={headingId} className="text-lg font-semibold tracking-tight">
              {session.name}
            </h2>
            <SessionStatusBadge session={session} />
          </div>
          <p className="text-sm tabular-nums">{sessionSummary(session)}</p>
          {note && <p className="text-muted-foreground text-sm">{note}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {canPublish && (
            <Button
              disabled={disabled}
              onClick={() => publishing.setConfirmSessionId(session.id)}
            >
              Publish hours for{" "}
              {plural(session.readyCount, "volunteer", "volunteers")}
            </Button>
          )}
          {session.published && (
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() => void publishing.resend(session)}
            >
              {publishing.busy === session.id && (
                <Spinner data-icon="inline-start" />
              )}
              Retry certificate delivery
            </Button>
          )}
        </div>
      </div>
      {session.attendees.length + session.paperCount === 0 ? (
        <p className="text-muted-foreground rounded-xl border px-4 py-6 text-sm">
          No approved volunteers or recorded attendance for this session yet.
          Add a walk-in or scan a completed sheet to begin.
        </p>
      ) : (
        <div className="bg-card min-w-0 rounded-xl border">
          <div className="border-b px-3 py-2">
            {/* Phones get a 2x2 track so every filter stays visible. */}
            <SegmentedControl
              role="group"
              aria-label={`Filter volunteers in ${session.name}`}
              className="grid h-auto w-full grid-cols-2 gap-0.5 sm:inline-flex sm:h-9 sm:w-fit sm:gap-0"
            >
              {HOURS_ROW_FILTERS.filter(
                (option) => option.value !== "paper" || session.paperCount > 0,
              ).map((option) => (
                <SegmentedItem
                  key={option.value}
                  active={filter === option.value}
                  aria-pressed={filter === option.value}
                  onClick={() => setFilter(option.value)}
                  className="max-sm:h-8 max-sm:justify-between"
                >
                  {option.label}
                  <span className="text-muted-foreground tabular-nums">
                    {counts[option.value]}
                  </span>
                </SegmentedItem>
              ))}
            </SegmentedControl>
          </div>
          {page.total === 0 ? (
            <p className="text-muted-foreground px-4 py-6 text-sm">
              {counts.all === 0 ? EMPTY_FILTER.all : EMPTY_FILTER[filter]}
            </p>
          ) : (
            <>
              <HoursRosterHeader />
              <HoursRosterRows
                projectId={projectId}
                rows={page.rows}
                format={format}
                disabled={disabled}
                edits={edits}
                publishing={publishing}
              />
            </>
          )}
          {page.nextStep > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
              <p className="text-muted-foreground text-sm tabular-nums">
                Showing {page.shown} of {page.total}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setPaging({
                    key: pageKey,
                    limit: page.shown + HOURS_PAGE_STEP,
                  })
                }
              >
                Show {page.nextStep} more
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
