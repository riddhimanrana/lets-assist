"use client";

import Link from "next/link";
import { useState } from "react";
import { CalendarDays, CalendarPlus, Compass, MapPin } from "lucide-react";
import { toast } from "sonner";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { DashboardAvatar } from "./DashboardAvatar";
import type { VolunteerDashboardData } from "./dashboard-data";

type Sessions = VolunteerDashboardData["upcomingSessions"];
const pageSize = 3;

function ShiftRow({ session }: { session: Sessions[number] }) {
  const [preparing, setPreparing] = useState(false);
  const pending = session.status !== "approved";
  async function save() {
    if (preparing) return;
    setPreparing(true);
    try {
      const calendar = await import("@/utils/ical");
      const content = calendar.generateShiftICalFile({
        projectId: session.projectId,
        title: session.projectTitle,
        scheduleId: session.scheduleId,
        shiftName: session.shiftName,
        location: session.location ?? "",
        tentative: pending,
        start: new Date(session.sessionStartTime),
        end: new Date(session.sessionEndTime),
      });
      calendar.downloadICalFile(
        content,
        calendar.generateICalFilename(
          { title: session.projectTitle },
          session.scheduleId,
        ),
      );
      toast.success(
        pending ? "Tentative calendar file prepared" : "Calendar file prepared",
      );
    } catch {
      toast.error("Couldn’t prepare the calendar file. Try again.");
    } finally {
      setPreparing(false);
    }
  }
  return (
    <li className="grid min-w-0 items-center gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <div className="hidden sm:block">
        <DashboardAvatar
          name={session.projectTitle}
          src={session.projectImage}
          square
        />
      </div>
      <div className="grid min-w-0 gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            prefetch={false}
            href={`/projects/${session.projectId}`}
            className="hover:text-primary min-w-0 font-medium underline-offset-4 hover:underline wrap-anywhere"
          >
            {session.projectTitle}
          </Link>
          <Badge variant={pending ? "warning" : "success"}>
            {pending ? "Pending" : "Confirmed"}
          </Badge>
          {session.inProgress && <Badge variant="outline">In progress</Badge>}
        </div>
        <p className="text-sm text-pretty">
          {session.shiftName && <>{session.shiftName} · </>}
          {session.timeLabel}
        </p>
        {session.location && (
          <p className="text-muted-foreground flex items-start gap-1.5 text-sm wrap-anywhere">
            <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {session.location}
          </p>
        )}
      </div>
      <Button
        variant="outline"
        className="w-fit"
        onClick={save}
        disabled={preparing}
        aria-label={`Save calendar file for ${session.projectTitle}, ${session.sessionDisplayName}`}
      >
        <CalendarPlus data-icon="inline-start" aria-hidden="true" />
        {preparing ? "Preparing…" : "Save .ics"}
      </Button>
    </li>
  );
}

export function UpcomingShifts({
  sessions,
  unavailable,
}: {
  sessions: Sessions;
  unavailable: boolean;
}) {
  const [limit, setLimit] = useState(pageSize);
  return (
    <Card data-tour-id="dashboard-upcoming" className="min-w-0">
      {unavailable ? (
        <CardContent>
          <ReadLoadError title="Upcoming sessions could not be loaded" />
        </CardContent>
      ) : sessions.length ? (
        <>
          <CardHeader>
            <CardTitle>Current and upcoming shifts</CardTitle>
          </CardHeader>
          <CardContent className="min-w-0">
            <ul className="divide-y">
              {sessions.slice(0, limit).map((session) => (
                <ShiftRow key={session.signupId} session={session} />
              ))}
            </ul>
            {sessions.length > limit && (
              <Button
                variant="outline"
                className="mt-4"
                onClick={() => setLimit((value) => value + pageSize)}
              >
                Show more shifts ({sessions.length - limit} remaining)
              </Button>
            )}
          </CardContent>
        </>
      ) : (
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <CalendarDays
              aria-hidden="true"
              className="text-muted-foreground hidden size-6 shrink-0 sm:block"
            />
            <div>
              <p className="font-medium">No upcoming shifts</p>
              <p className="text-muted-foreground text-sm">
                Find a shift by date, place or organization.
              </p>
            </div>
          </div>
          <Button asChild variant="outline">
            <Link href="/home">
              <Compass data-icon="inline-start" />
              Browse opportunities
            </Link>
          </Button>
        </CardContent>
      )}
    </Card>
  );
}
