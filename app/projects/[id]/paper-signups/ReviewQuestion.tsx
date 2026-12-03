"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  CLEAN_TIME_CONFIDENCE,
  formatMinutes,
  sessionTrimPatch,
  sessionEndPatch,
} from "@/lib/projects/paper-signup/review-triage";
import { rowLocation, type TriagedRow } from "./ReviewRows";
import {
  localDateTime,
  localDateTimeCandidates,
  inspectAttendanceIntervals,
} from "@/lib/projects/paper-signup/intervals";
import { hasClearTimes, hasExactSignup } from "./useReviewBatch";
import type { useReviewBatch } from "./useReviewBatch";

type Review = ReturnType<typeof useReviewBatch>;

export function ReviewQuestion({
  entry: { row, triage },
  candidates,
  busy,
  answer,
  onEdit,
  timezone,
  window,
  sourceUrl,
}: {
  entry: TriagedRow;
  candidates: Review["candidates"];
  answer: Review["answer"];
  busy: boolean;
  onEdit: () => void;
  timezone: string;
  window: { startsAt: number; endsAt: number } | null;
  sourceUrl?: string;
}) {
  const [identity, setIdentity] = useState("");
  const location = rowLocation(row);
  const who = row.name || `the volunteer on ${location.line}`;
  const issue = triage.issues[0]?.code;
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const time = (value: string | null) =>
    value && Number.isFinite(Date.parse(value))
      ? clock.format(new Date(value))
      : "Missing";
  const identityOnly =
    window &&
    (row.reviewAcknowledged || hasClearTimes(row)) &&
    triage.minutes !== null &&
    !triage.needsReason &&
    triage.issues.length > 0 &&
    triage.issues.every(({ code }) =>
      [
        "no_email",
        "no_match",
        "weak_match",
        "ambiguous_match",
        "printed_contact_conflict",
        "not_included",
      ].includes(code),
    );
  const attendanceOnly = identity === "attendance-only";
  const useEmail = identity === "email";
  const isWalkIn = attendanceOnly || useEmail;
  const canUseEmail =
    Boolean(row.email) && !row.matchSignupId && issue === "no_match";
  const endPatch = issue === "missing_time_out" && sessionEndPatch(row, window);
  // Only the departure is supplied by this answer. Every other field must
  // already qualify for routine confirmation, including the written arrival.
  const endVisit =
    endPatch &&
    inspectAttendanceIntervals(endPatch.attendanceIntervals, window);
  const confirmAtEnd =
    endVisit &&
    endVisit.problems.length === 0 &&
    !endVisit.outsideSession &&
    row.reviewRevision === 0 &&
    row.decision === "include" &&
    !row.outcomeDetail &&
    hasExactSignup(row) &&
    triage.issues.length === 1 &&
    (row.fieldConfidence.timeIn ?? 0) >= CLEAN_TIME_CONFIDENCE;
  const visit = row.attendanceIntervals[0];
  const [arrival, setArrival] = useState(() =>
    localDateTime(visit?.checkIn ?? null, timezone),
  );
  const [departure, setDeparture] = useState(() =>
    localDateTime(visit?.checkOut ?? null, timezone),
  );
  const timeIssue = [
    "missing_time_in",
    "missing_time_out",
    "invalid_times",
    "unclear_time",
  ].includes(issue ?? "");
  const exactIdentity =
    hasExactSignup(row) &&
    row.decision === "include" &&
    (row.identityConfirmed ||
      (row.reviewRevision === 0 &&
        triage.issues.every(({ code }) =>
          [
            "missing_time_in",
            "missing_time_out",
            "invalid_times",
            "unclear_time",
          ].includes(code),
        )));
  const editVisit =
    timeIssue &&
    row.attendanceIntervals.length <= 1 &&
    !row.outcomeDetail &&
    !!window &&
    (exactIdentity ||
      (!row.matchSignupId && !row.hints?.otherSession && !!row.name));
  const arrivals = editVisit ? localDateTimeCandidates(arrival, timezone) : [];
  const departures = editVisit
    ? localDateTimeCandidates(departure, timezone)
    : [];
  const correctedVisit = {
    checkIn: arrivals.length === 1 ? arrivals[0] : null,
    checkOut: departures.length === 1 ? departures[0] : null,
  };
  const inspection = inspectAttendanceIntervals([correctedVisit], window);
  const timeForm = editVisit && (
    <div className="grid min-w-0 gap-2">
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1 text-sm">
          Time in
          <input
            className="min-w-0 w-full rounded-lg border p-2"
            type="datetime-local"
            value={arrival}
            disabled={busy}
            onChange={(e) => setArrival(e.target.value)}
          />
        </label>
        <label className="grid min-w-0 gap-1 text-sm">
          Time out
          <input
            className="min-w-0 w-full rounded-lg border p-2"
            type="datetime-local"
            value={departure}
            disabled={busy}
            onChange={(e) => setDeparture(e.target.value)}
          />
        </label>
      </div>
      <p className="text-muted-foreground text-sm">
        {timezone}
        {inspection.minutes !== null &&
          ` · ${formatMinutes(inspection.minutes)}`}
      </p>
      {inspection.outsideSession && (
        <p className="text-sm">
          Use Correct details to record why the visit extends outside the
          session.
        </p>
      )}
      {((arrival && arrivals.length !== 1) ||
        (departure && departures.length !== 1)) && (
        <p className="text-sm">
          Check the local clock time. Use Correct details to choose a
          daylight-saving occurrence.
        </p>
      )}
      {correctedVisit.checkIn &&
        correctedVisit.checkOut &&
        inspection.problems.map((problem) => (
          <p key={problem} className="text-sm">
            {problem}
          </p>
        ))}
      <Button
        className="w-full sm:w-fit"
        disabled={
          busy || inspection.minutes === null || inspection.outsideSession
        }
        onClick={() => {
          if (inspection.minutes === null || inspection.outsideSession) return;
          void answer(row, {
            attendanceIntervals: [correctedVisit],
            checkInTime: correctedVisit.checkIn,
            checkOutTime: correctedVisit.checkOut,
            reviewAcknowledged: true,
            identityConfirmed: exactIdentity,
            ...(exactIdentity ? { decision: "include" } : {}),
          });
        }}
      >
        Confirm times
      </Button>
    </div>
  );
  const trimPatch =
    triage.bucket === "clean" &&
    triage.needsReason &&
    sessionTrimPatch(row, window);
  const questions = {
    missing_time_out: `When did ${who} leave?`,
    missing_time_in: `When did ${who} arrive?`,
    duplicate: `Was ${who} listed twice?`,
    other_session: `Did ${who} attend this session?`,
    save_failed: `What needs correcting for ${who}?`,
    unclear_name: `Whose name is on ${location.line}?`,
    invalid_times: `What times did ${who} attend?`,
    unclear_time: `What times did ${who} attend?`,
    no_email: `Did ${who} sign up or walk in?`,
    no_match: `Did ${who} sign up or walk in?`,
  };
  const question =
    issue && issue in questions
      ? questions[issue as keyof typeof questions]
      : triage.needsReason
        ? `Should ${who}’s time outside the session count?`
        : `Which signup belongs to ${who}?`;
  const confirm = () => {
    if (
      !identityOnly ||
      !identity ||
      (isWalkIn && !row.name) ||
      (useEmail && !canUseEmail) ||
      (!isWalkIn && !candidates.some(({ id }) => id === identity))
    )
      return;
    void answer(row, {
      decision: "include",
      ...(attendanceOnly ? { email: null } : {}),
      matchSignupId: isWalkIn ? null : identity,
      reviewAcknowledged: true,
      identityConfirmed: true,
    });
  };
  return (
    <div className="grid min-w-0 gap-3">
      <p className="text-muted-foreground text-sm">
        {[location.photo, location.line].filter(Boolean).join(" · ")}
        {sourceUrl && (
          <>
            {" "}
            ·{" "}
            <a
              href={sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              View photo
            </a>
          </>
        )}
      </p>
      <h3 className="text-xl font-semibold break-words" aria-live="polite">
        {question}
      </h3>
      {(!timeForm || endPatch) && (
        <div className="text-sm">
          {row.attendanceIntervals.map((visit, index) => (
            <p key={index}>
              {time(visit.checkIn)} – {time(visit.checkOut)}
            </p>
          ))}
          {triage.minutes !== null && <p>{formatMinutes(triage.minutes)}</p>}
        </div>
      )}
      {row.hints?.meridiemAssumed && (
        <p className="text-sm">AM or PM was inferred from the session.</p>
      )}
      {triage.issues[0] && (
        <p className="text-muted-foreground text-sm">
          {triage.issues[0].label}
        </p>
      )}
      {identityOnly && (
        <label className="grid gap-1 text-sm font-medium">
          Signup or walk-in
          <select
            className="min-w-0 w-full rounded-lg border bg-background p-2"
            value={identity}
            disabled={busy}
            onChange={(event) => setIdentity(event.target.value)}
          >
            <option value="">Choose a person</option>
            {row.name && (
              <option value="attendance-only">
                Walk-in · attendance only (no hours)
              </option>
            )}
            {row.name && canUseEmail && (
              <option value="email">Use {row.email} for hours</option>
            )}
            {candidates.map(({ id, name, email }) => (
              <option key={id} value={id}>
                {name}
                {email ? ` (${email})` : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {timeForm &&
        (endPatch ? (
          <details>
            <summary className="cursor-pointer text-sm underline">
              Enter different times
            </summary>
            {timeForm}
          </details>
        ) : (
          timeForm
        ))}
      <div className="flex flex-wrap gap-2">
        {identityOnly && (
          <Button disabled={busy || !identity} onClick={confirm}>
            {attendanceOnly
              ? "Include without hours"
              : "Confirm person and times"}
          </Button>
        )}
        {endPatch && (
          <Button
            disabled={busy}
            onClick={() =>
              void answer(row, {
                ...endPatch,
                ...(confirmAtEnd
                  ? {
                      identityConfirmed: true,
                      reviewAcknowledged: true,
                      decision: "include",
                    }
                  : {}),
              })
            }
          >
            Use session end ({time(endPatch.checkOutTime)})
          </Button>
        )}
        {trimPatch && (
          <Button
            disabled={busy}
            onClick={() =>
              void answer(row, {
                ...trimPatch,
                identityConfirmed: true,
                reviewAcknowledged: true,
                decision: "include",
                checkInTime: trimPatch.attendanceIntervals[0].checkIn,
                checkOutTime: trimPatch.attendanceIntervals.at(-1)?.checkOut,
              })
            }
          >
            Count only time within the session
          </Button>
        )}
        <Button
          variant={
            identityOnly || editVisit || endPatch || trimPatch
              ? "outline"
              : "default"
          }
          disabled={busy}
          onClick={onEdit}
        >
          {identityOnly || editVisit
            ? "Correct details"
            : triage.needsReason
              ? "Review written times"
              : "Review this line"}
        </Button>
      </div>
    </div>
  );
}
