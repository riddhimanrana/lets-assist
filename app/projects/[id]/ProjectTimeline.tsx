"use client";

import { useState } from "react";
import { CalendarDays, Check, Clock, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { ProjectManagementLinks } from "@/components/projects/ProjectManagementLinks";
import {
  getQrAvailability,
  QR_EARLY_WINDOW_MS,
} from "@/lib/attendance/schedule";
import {
  formatShiftRange,
  formatShiftStart,
} from "@/lib/projects/project-shifts";
import { useHydrated } from "@/hooks/useHydrated";
import type { Project } from "@/types";
import type { OrganizerSchedule } from "./creator-dashboard-sessions";

type Session = OrganizerSchedule["sessions"][number];

function TimelineShift({
  project,
  session,
  now,
  schedule,
}: {
  project: Project;
  session: Session;
  now: number;
  schedule: OrganizerSchedule;
}) {
  const { timezone, tracksHours } = schedule;
  const cancelled = project.status === "cancelled";
  const complete = now >= session.endsAt;
  const live = !cancelled && !complete && now >= session.startsAt;
  const method = project.verification_method;
  const checkIn = method === "manual" || method === "qr-code";
  const open = getQrAvailability(session, now) === "scannable";
  const span = formatShiftRange(
    new Date(session.startsAt),
    new Date(session.endsAt),
    timezone,
  );
  return (
    <li className="relative grid gap-2 pb-5 pl-9 last:pb-0">
      <span className="bg-muted text-foreground absolute top-0 left-0 grid size-6 place-items-center rounded-full">
        {complete && !cancelled ? (
          <Check className="size-4" aria-hidden />
        ) : (
          <Clock className="size-4" aria-hidden />
        )}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 font-medium wrap-anywhere">{session.name}</h3>
        <Badge
          variant={cancelled ? "destructive" : live ? "success" : "outline"}
        >
          {cancelled
            ? "Cancelled"
            : complete
              ? "Ended"
              : live
                ? "In progress"
                : "Upcoming"}
        </Badge>
      </div>
      <p className="text-sm">{span}</p>
      {!cancelled && !complete && checkIn && (
        <p className="text-muted-foreground text-sm">
          {open
            ? method === "qr-code"
              ? "QR check-in is open."
              : "Manual check-in is open."
            : "Check-in opens " +
              formatShiftStart(
                new Date(session.startsAt - QR_EARLY_WINDOW_MS),
                timezone,
              ) +
              "."}
        </p>
      )}
      {!cancelled && tracksHours && (complete || live) && (
        <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
          <Users aria-hidden className="size-4" />
          <span>{session.attendedCount} attended</span>
          {session.published ? (
            <Badge variant="success">Hours published</Badge>
          ) : (
            complete &&
            session.attendedCount > 0 && (
              <Badge variant="warning">Review hours</Badge>
            )
          )}
        </div>
      )}
    </li>
  );
}

function ShiftList({ project, schedule, now }: TimelineProps) {
  const { sessions } = schedule;
  const multiple = sessions.length > 1;
  const byRole = project.event_type === "sameDayMultiArea";
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(16);
  const key = (session: Session) =>
    byRole ? session.scheduleId : session.date;
  const options = Array.from(new Set(sessions.map(key)));
  const visible = filter
    ? sessions.filter((session) => key(session) === filter)
    : sessions;
  return (
    <>
      {multiple && options.length > 1 && (
        <NativeSelect
          aria-label={byRole ? "Filter by role" : "Filter by day"}
          className="w-full min-w-0"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
            setLimit(16);
          }}
        >
          <NativeSelectOption value="">
            {byRole ? "All roles" : "All days"}
          </NativeSelectOption>
          {options.map((value) => (
            <NativeSelectOption key={value} value={value}>
              {value}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
      {visible.length ? (
        <>
          <p className="text-muted-foreground text-sm" role="status">
            {visible.length} {visible.length === 1 ? "shift" : "shifts"} ·{" "}
            {schedule.tracksHours ? "Hours tracked" : "Signups only"}
          </p>
          <ol
            aria-label="Scheduled shifts"
            className="relative before:absolute before:top-2 before:bottom-2 before:left-3 before:border-l"
            data-testid="timeline-container"
          >
            {visible.slice(0, limit).map((session) => (
              <TimelineShift
                key={session.scheduleId}
                project={project}
                session={session}
                schedule={schedule}
                now={now}
              />
            ))}
          </ol>
          {visible.length > limit && (
            <Button
              variant="outline"
              onClick={() => setLimit((count) => count + 16)}
            >
              Show more shifts
            </Button>
          )}
        </>
      ) : (
        <p role="status">No shifts to display. Check the project schedule.</p>
      )}
      <ProjectManagementLinks project={project} />
    </>
  );
}

type TimelineProps = {
  project: Project;
  schedule: OrganizerSchedule;
  now: number;
};

export default function ProjectTimeline(props: TimelineProps) {
  const hydrated = useHydrated();
  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button
            disabled={!hydrated}
            variant="outline"
            className="flex-1 sm:flex-none"
          />
        }
      >
        <CalendarDays data-icon="inline-start" aria-hidden /> Timeline
      </DialogTrigger>
      <DialogContent className="grid-cols-[minmax(0,1fr)] gap-4 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Project timeline</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {props.project.title} · Times in{" "}
            {props.schedule.timezone.replaceAll("_", " ")}
          </DialogDescription>
        </DialogHeader>
        <ShiftList {...props} />
      </DialogContent>
    </Dialog>
  );
}
