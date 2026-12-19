import { ArrowRight, Check, LogOut } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  attendanceLabels,
  nextAttendanceStep,
  type AttendanceEntry,
  type AttendanceRoster,
} from "./attendance-format";

type Props = {
  roster: AttendanceRoster;
  entries: AttendanceEntry[];
  clock: (value: string | null) => string;
  now: number;
  busy: ReadonlySet<string>;
  interactive: boolean;
  record: (entry: AttendanceEntry, action: "in" | "out") => void;
};

function AttendanceControl({
  entry,
  roster,
  now,
  busy,
  interactive,
  record,
}: Pick<Props, "now" | "roster" | "busy" | "interactive" | "record"> & {
  entry: AttendanceEntry;
}) {
  const step = nextAttendanceStep(roster, entry, now);
  const { row, status } = entry;
  if ("note" in step) {
    const link =
      !roster.closed &&
      (status === "pending" && row.confirmed
        ? "signups"
        : step.note === "Review in Hours"
          ? "hours"
          : null);
    return link ? (
      <Link
        className="inline-flex items-center gap-1 text-sm font-medium underline underline-offset-4"
        href={`/projects/${roster.id}/${link}`}
      >
        {link === "signups" ? "Review signup" : step.note}
        <ArrowRight className="size-3.5" aria-hidden="true" />
      </Link>
    ) : (
      <span className="text-muted-foreground text-sm">{step.note}</span>
    );
  }
  const saving = busy.has(row.id);
  const checkIn = step.action === "in";
  const Icon = checkIn ? Check : LogOut;
  const late = entry.shift && now >= entry.shift.endsAt;
  const label = checkIn ? "Check in" : late ? "Use shift end" : "Check out";
  return (
    <Button
      className="max-md:h-10 max-md:w-full md:min-w-30"
      variant={checkIn ? "default" : "outline"}
      disabled={!interactive || saving}
      aria-busy={saving}
      aria-label={`${label}${late ? " for" : ""} ${row.name}`}
      onClick={() => record(entry, step.action)}
    >
      {saving ? (
        <Spinner data-icon="inline-start" />
      ) : (
        <Icon data-icon="inline-start" aria-hidden="true" />
      )}
      {saving ? "Saving…" : label}
    </Button>
  );
}

export function AttendanceTable({ entries, clock, ...props }: Props) {
  return (
    <ul
      aria-label="Volunteer attendance"
      className="divide-y overflow-hidden rounded-xl border"
    >
      {entries.map((entry) => {
        const { row, shift, status } = entry;
        return (
          <li
            key={row.id}
            className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-center gap-3 p-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_8.5rem] lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_14rem_9rem] lg:gap-5"
          >
            <div className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
              <p className="font-medium">
                {row.name}
                {row.guest && (
                  <span className="text-muted-foreground text-xs font-normal">
                    {" "}
                    · Guest
                  </span>
                )}
              </p>
              {row.email && (
                <span className="text-muted-foreground text-sm">
                  {row.email}
                </span>
              )}
              {row.phone && (
                <span className="text-muted-foreground text-sm">
                  {row.phone}
                </span>
              )}
            </div>
            <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
              <span className="text-sm font-medium">
                {shift?.label || "Unknown shift"}
              </span>
              {shift && (
                <span className="text-muted-foreground text-xs leading-relaxed">
                  {shift.range}
                </span>
              )}
            </div>
            <div className="grid min-w-0 gap-1.5 md:max-lg:col-span-2">
              <Badge
                variant={
                  status === "completed"
                    ? "success"
                    : status === "present"
                      ? "info"
                      : status === "waiting"
                        ? "neutral"
                        : "warning"
                }
              >
                {!row.confirmed ? "Not confirmed" : attendanceLabels[status]}
              </Badge>
              {(row.checkIn || row.checkOut) && (
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 text-xs tabular-nums">
                  <dt className="text-muted-foreground">In</dt>
                  <dd>{clock(row.checkIn)}</dd>
                  <dt className="text-muted-foreground">Out</dt>
                  <dd>{clock(row.checkOut)}</dd>
                </dl>
              )}
            </div>
            <div className="md:text-right md:max-lg:col-start-3 md:max-lg:row-span-2 md:max-lg:row-start-1">
              <AttendanceControl {...props} entry={entry} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
