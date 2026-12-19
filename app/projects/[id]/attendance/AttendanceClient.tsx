"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Printer,
  RefreshCw,
  Search,
  UserRoundSearch,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { buttonVariants } from "@/components/ui/button-variants";
import { AttendanceTools } from "@/components/projects/AttendanceTools";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { NativeSelect } from "@/components/ui/native-select";
import { useHydrated } from "@/hooks/useHydrated";
import { QR_EARLY_WINDOW_MS } from "@/lib/attendance/schedule";
import { checkInParticipant, checkOutParticipant } from "../actions";
import { ProjectToolBreadcrumb } from "../ProjectToolBreadcrumb";
import { AttendanceTable } from "./AttendanceTable";
import { AttendancePrint } from "./AttendancePrint";
import {
  attendanceClock,
  attendanceEntries,
  attendanceLabels,
  filterAttendance,
  formatAttendanceStartTime,
  initialFilters,
  pageSize,
  type AttendanceEntry,
  type AttendanceRoster,
  type AttendanceFilters,
} from "./attendance-format";

const layout =
  "container mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-5 px-4 py-6 sm:px-6";

// Wait only for actual shift boundaries. The server remains the authority on
// times and rechecks access before a newly opened list can contain any names.
function useAttendanceClock(roster: AttendanceRoster) {
  const router = useRouter();
  const [tick, setTick] = useState(roster.loadedAt);
  useEffect(() => {
    if (roster.method === "signup-only" || roster.opensAt === null) return;
    const loaded = roster.loadedAt;
    const mounted = Date.now();
    const times = roster.shifts
      .flatMap((s) => [s.startsAt - QR_EARLY_WINDOW_MS, s.endsAt])
      .filter((t) => t > loaded)
      .sort((a, b) => a - b);
    let timer: number | undefined;
    function schedule() {
      const current = loaded + Math.max(0, Date.now() - mounted);
      const next = times.find((t) => t > current);
      if (next !== undefined) {
        timer = window.setTimeout(
          () => {
            if (roster.opensAt !== null && loaded < roster.opensAt) {
              router.refresh();
              return;
            }
            setTick(loaded + Math.max(0, Date.now() - mounted));
            schedule();
          },
          Math.min(next - current + 100, 2_147_483_647),
        );
      }
    }
    function refreshOnReturn() {
      if (document.visibilityState === "visible") router.refresh();
    }
    schedule();
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, [roster, router]);
  return Math.max(roster.loadedAt, tick);
}

export function AttendanceClient({ roster }: { roster: AttendanceRoster }) {
  const now = useAttendanceClock(roster);
  const router = useRouter();
  const [refreshing, refresh] = useTransition();
  const hydrated = useHydrated();
  const signupOnly = roster.method === "signup-only";
  const breadcrumb = (
    <ProjectToolBreadcrumb
      projectId={roster.id}
      projectTitle={roster.title}
      current="Attendance"
    />
  );
  const linkStyle = buttonVariants({ variant: "outline", size: "sm" });
  const signups = (
    <Link className={linkStyle} href={`/projects/${roster.id}/signups`}>
      View signups
    </Link>
  );
  const reload = (
    <Button
      variant="outline"
      disabled={refreshing || !hydrated}
      onClick={() => refresh(() => router.refresh())}
    >
      <RefreshCw
        data-icon="inline-start"
        className={refreshing ? "motion-safe:animate-spin" : undefined}
        aria-hidden="true"
      />
      {refreshing ? "Refreshing…" : "Refresh"}
    </Button>
  );
  if (
    signupOnly ||
    roster.opensAt === null ||
    roster.loadedAt < roster.opensAt
  ) {
    const firstStart = roster.shifts[0]?.startsAt;
    const first =
      firstStart !== undefined
        ? formatAttendanceStartTime(new Date(firstStart), roster.timeZone)
        : null;
    return (
      <div className={layout}>
        <PageHeader
          breadcrumb={breadcrumb}
          title="Attendance records"
          actions={!signupOnly && reload}
        />
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarClock aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>
              {signupOnly
                ? "This project only collects signups"
                : first
                  ? "Attendance management not yet available"
                  : "Check the project schedule"}
            </EmptyTitle>
            <EmptyDescription>
              {signupOnly ? (
                "Review the signup list for names and contact details."
              ) : first ? (
                <>
                  Attendance opens two hours before the event. First session
                  starts at: {first}
                </>
              ) : (
                "No valid shift times were found. Review the project dates and time zone before taking attendance."
              )}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {signups}
            {!signupOnly && first && !roster.closed && (
              <Link
                className={linkStyle}
                href={`/projects/${roster.id}/attendance-sheet`}
              >
                Print attendance sheet
              </Link>
            )}
          </EmptyContent>
        </Empty>
      </div>
    );
  }
  return (
    <div className={layout}>
      <PageHeader
        breadcrumb={breadcrumb}
        title="Attendance records"
        description={
          roster.closed
            ? "This project is closed. You can still review existing records."
            : roster.method === "auto"
              ? "Attendance is automatic. Check the records here and review any corrections in Hours."
              : "Late checkouts use the shift end. Make corrections in Hours."
        }
        actions={reload}
      />
      <AttendanceList
        roster={roster}
        now={now}
        interactive={hydrated && !refreshing}
      />
      <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
        {!roster.closed && <AttendanceTools projectId={roster.id} />}
        <div className="flex flex-wrap gap-2">
          {signups}
          <Link className={linkStyle} href={`/projects/${roster.id}/hours`}>
            Review hours
          </Link>
        </div>
      </div>
    </div>
  );
}

function AttendanceList({
  roster,
  now,
  interactive,
}: {
  roster: AttendanceRoster;
  now: number;
  interactive: boolean;
}) {
  const router = useRouter();
  const heading = useRef<HTMLParagraphElement>(null);
  const [filters, setFilters] = useState(initialFilters);
  const [requested, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const locks = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const entries = useMemo(() => attendanceEntries(roster), [roster]);
  const matching = useMemo(
    () => filterAttendance(entries, filters),
    [entries, filters],
  );
  const clock = useMemo(
    () => attendanceClock(roster.timeZone),
    [roster.timeZone],
  );
  const pages = Math.ceil(matching.length / pageSize);
  const page = Math.max(0, Math.min(requested, pages - 1));
  const hasUnknown = entries.some((e) => !e.shift);
  const counts = useMemo(() => {
    const totals: Record<AttendanceEntry["status"], number> = {
      pending: 0,
      review: 0,
      waiting: 0,
      present: 0,
      completed: 0,
    };
    for (const entry of entries) totals[entry.status]++;
    return totals;
  }, [entries]);

  function update(patch: Partial<AttendanceFilters>) {
    setPage(0);
    setFilters((current) => ({ ...current, ...patch }));
  }
  function navigate(index: number) {
    setPage(index);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }

  async function record({ row }: AttendanceEntry, action: "in" | "out") {
    const signupId = row.id;
    if (!interactive || locks.current.has(signupId)) return;
    locks.current.add(signupId);
    setBusy(new Set(locks.current));
    setError(null);
    try {
      const result =
        action === "in"
          ? await checkInParticipant(signupId)
          : await checkOutParticipant(signupId);
      if (!result.success) {
        setError(result.error);
        router.refresh();
        return;
      }
      const recorded =
        "checkInTime" in result ? result.checkInTime : result.checkOutTime;
      const label = action === "in" ? "Check-in" : "Checkout";
      toast.success(
        `${label} ${result.alreadyRecorded ? "already saved" : "saved"} for ${row.name} · ${clock(recorded)}`,
      );
    } catch {
      setError(
        "We couldn’t confirm that time. Check the refreshed roster before trying again.",
      );
      router.refresh();
    } finally {
      locks.current.delete(signupId);
      setBusy(new Set(locks.current));
    }
  }

  if (!entries.length)
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <UserRoundSearch aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>No active signups</EmptyTitle>
          <EmptyDescription>
            {roster.closed
              ? "This project has no active signup records."
              : "Volunteers will appear here after signing up. You can also enter attendance from a paper sheet."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );

  return (
    <>
      <div
        role="group"
        aria-label="Filter by attendance"
        className="grid min-w-0 grid-cols-2 gap-2 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none"
      >
        {Object.entries(attendanceLabels).map(([key, label]) => {
          const count = counts[key as AttendanceEntry["status"]];
          const selected = key === filters.status;
          if (key === "review" && !count && !selected) return null;
          const title = key === "pending" ? "Pending" : label;
          return (
            <Button
              key={key}
              variant={selected ? "default" : "outline"}
              aria-pressed={selected}
              aria-label={`${title}, ${count}`}
              disabled={!interactive}
              onClick={() => update({ status: selected ? "" : key })}
              className="h-auto min-h-11 min-w-0 flex-wrap justify-between gap-x-1 gap-y-0 px-2.5 py-1.5 text-left text-xs whitespace-normal max-sm:last:odd:col-span-2 sm:px-4 sm:text-sm"
            >
              {title}
              <span className="text-base font-semibold tabular-nums">
                {count}
              </span>
            </Button>
          );
        })}
      </div>
      <section
        aria-label="Attendance roster"
        className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3"
      >
        <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-[minmax(13rem,1fr)_minmax(0,1fr)_auto]">
          <InputGroup
            className={
              roster.shifts.length < 2 && !hasUnknown
                ? "col-span-2"
                : "max-sm:col-span-2"
            }
          >
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Find a volunteer"
              disabled={!interactive}
              type="search"
              placeholder="Name, email or phone"
              value={filters.query}
              onChange={(event) => update({ query: event.target.value })}
            />
          </InputGroup>
          {(roster.shifts.length > 1 || hasUnknown) && (
            <NativeSelect
              className="w-full min-w-0"
              aria-label="Filter by shift"
              disabled={!interactive}
              value={filters.shift}
              onChange={(event) => update({ shift: event.target.value })}
            >
              <option value="">All shifts</option>
              {roster.shifts.map((s) => (
                <option key={s.id} value={"s:" + s.id}>
                  {s.label} · {s.range}
                </option>
              ))}
              {hasUnknown && <option value="unknown">Unknown shift</option>}
            </NativeSelect>
          )}
          <NativeSelect
            className={
              roster.shifts.length < 2 && !hasUnknown
                ? "w-full min-w-0 max-sm:col-span-2"
                : "w-full min-w-0"
            }
            aria-label="Sort attendance"
            disabled={!interactive}
            value={filters.sort}
            onChange={(event) => update({ sort: event.target.value })}
          >
            <option value="name">Name A–Z</option>
            <option value="name-desc">Name Z–A</option>
            <option value="recent">Latest check-in</option>
            <option value="earliest">Earliest check-in</option>
          </NativeSelect>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            tabIndex={-1}
            ref={heading}
            className="text-muted-foreground scroll-mt-24 text-sm [overflow-wrap:anywhere]"
            role="status"
          >
            {matching.length} of {entries.length}{" "}
            {entries.length === 1 ? "signup" : "signups"} ·{" "}
            {roster.timeZone.replaceAll("_", " ")}
          </p>
          <div className="flex flex-wrap gap-1">
            {(filters.shift || filters.status || filters.query) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => update(initialFilters)}
              >
                Clear filters
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={!interactive || !!busy.size || !matching.length}
              onClick={() => window.print()}
            >
              <Printer data-icon="inline-start" aria-hidden="true" />
              Print attendance
            </Button>
          </div>
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertTitle>Couldn’t record attendance</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
            <Button size="sm" variant="outline" onClick={() => setError(null)}>
              Dismiss
            </Button>
          </Alert>
        )}
        {matching.length ? (
          <AttendanceTable
            roster={roster}
            entries={matching.slice(page * pageSize, (page + 1) * pageSize)}
            now={now}
            busy={busy}
            interactive={interactive}
            clock={clock}
            record={record}
          />
        ) : (
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>No matching volunteers</EmptyTitle>
              <EmptyDescription>
                Try another search or clear the filters to see every active
                signup.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {pages > 1 && (
          <nav
            aria-label="Attendance pages"
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <Button
              size="sm"
              variant="outline"
              disabled={!interactive || page === 0}
              onClick={() => navigate(page - 1)}
            >
              <ArrowLeft aria-hidden="true" />
              Previous
            </Button>
            <span className="text-muted-foreground text-sm">
              Page {page + 1} of {pages}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={!interactive || page + 1 >= pages}
              onClick={() => navigate(page + 1)}
            >
              Next
              <ArrowRight aria-hidden="true" />
            </Button>
          </nav>
        )}
      </section>
      <AttendancePrint roster={roster} entries={matching} clock={clock} />
    </>
  );
}
