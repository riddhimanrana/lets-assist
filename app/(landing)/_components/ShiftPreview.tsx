"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { CalendarDays, CheckCircle2, Expand, MapPin } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { formatTimeTo12Hour } from "@/lib/utils";
import { formatHoursDuration } from "@/lib/format/hours";
import { formatDateDisplay } from "@/utils/project";
import { buildDemoProject } from "./demo-project";

// The full signup form, waiver editor and calendar integrations are unnecessary
// until someone asks to explore the example project.
const ProjectDetails = dynamic(
  () => import("@/app/projects/[id]/ProjectDetails"),
  {
    loading: () => (
      <p className="p-6" role="status">
        Loading the project demo…
      </p>
    ),
  },
);

function shiftLength({
  startTime,
  endTime,
}: {
  startTime: string;
  endTime: string;
}) {
  const minutes = (time: string) => {
    const [hours, mins] = time.split(":").map(Number);
    return hours * 60 + mins;
  };
  return formatHoursDuration((minutes(endTime) - minutes(startTime)) / 60);
}

export function ShiftPreview({ demoDateAnchor }: { demoDateAnchor: string }) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<number | null>(null);
  const { project, days, creator, organization, remainingSlots } = useMemo(
    () => buildDemoProject(demoDateAnchor),
    [demoDateAnchor],
  );
  const chosen = choice === null ? null : days[choice].slots[0];

  return (
    <Card
      id="live-demo"
      className="mx-auto w-full min-w-0 max-w-xl gap-0 rounded-2xl pt-0"
    >
      <div className="relative aspect-[2.4] w-full overflow-hidden sm:aspect-[2.6]">
        <Image
          src={project.cover_image_url!}
          alt="Volunteers cleaning up the shoreline in Santa Cruz"
          fill
          sizes="(min-width: 1280px) 542px, (min-width: 1024px) 43vw, (min-width: 640px) 576px, calc(100vw - 32px)"
          preload
          className="object-cover"
        />
        <span className="bg-background text-foreground absolute top-3 left-3 rounded-full px-3 py-1 text-xs font-medium">
          Interactive demo
        </span>
      </div>
      <CardContent className="grid gap-4 p-4 sm:p-6">
        <div className="grid gap-2">
          <h2 className="text-xl leading-tight font-semibold tracking-tight wrap-break-word sm:text-2xl">
            {project.title}
          </h2>
          <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="size-4" aria-hidden="true" />
              {formatDateDisplay(project)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="size-4" aria-hidden="true" />
              Santa Cruz, CA
            </span>
          </div>
        </div>
        <div
          className="divide-y border-y"
          role="group"
          aria-label="Try a sample signup"
        >
          {days.map(({ date, slots }, index) => {
            const slot = slots[0];
            const selected = index === choice;
            return (
              <div
                key={date}
                className="flex items-center justify-between gap-2 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium">{slot.name}</p>
                  <p className="text-muted-foreground mt-0.5 text-xs sm:text-sm">
                    {format(parseISO(date), "MMM d")} ·{" "}
                    {formatTimeTo12Hour(slot.startTime)} –{" "}
                    {formatTimeTo12Hour(slot.endTime)}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={selected ? "secondary" : "outline"}
                  aria-label={`Try signup for ${slot.name}`}
                  aria-pressed={selected}
                  onClick={() => setChoice(selected ? null : index)}
                >
                  {selected && <CheckCircle2 aria-hidden="true" />}
                  {selected ? "Selected" : "Try signup"}
                </Button>
              </div>
            );
          })}
        </div>
        <p
          role="status"
          className="text-muted-foreground min-h-10 text-sm text-pretty"
        >
          {chosen ? (
            <>
              <strong className="text-foreground font-medium">
                {shiftLength(chosen)} shift.
              </strong>{" "}
              After check-in and check-out, the organizer reviews your hours
              before issuing a certificate.
            </>
          ) : (
            "Try a shift to see how it counts toward your service hours. This example won’t reserve a spot."
          )}
        </p>
      </CardContent>
      <CardFooter className="flex flex-wrap justify-between gap-2 px-4 py-3 sm:px-6">
        <span className="text-muted-foreground text-xs sm:text-sm">
          Sample project
        </span>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger render={<Button variant="ghost" size="sm" />}>
            <Expand aria-hidden="true" data-icon="inline-start" />
            Explore full project
          </DialogTrigger>
          <DialogContent data-lenis-prevent className="gap-0 p-0 sm:max-w-6xl">
            <DialogHeader className="border-b py-4 pr-14 pl-4 sm:pl-6">
              <DialogTitle>Interactive project demo</DialogTitle>
              <DialogDescription>
                Explore the signup flow with sample details. No place will be
                reserved.
              </DialogDescription>
            </DialogHeader>
            {open && (
              <ProjectDetails
                project={project}
                creator={creator}
                organization={organization}
                initialSlotData={{
                  remainingSlots,
                  userSignups: {},
                  rejectedSlots: {},
                  attendedSlots: {},
                  pendingSlots: {},
                }}
                initialIsCreator={false}
                initialCanManageProject={false}
                initialUser={null}
                userSignupsData={[]}
                demoMode
                demoPublicAttendees={[]}
              />
            )}
          </DialogContent>
        </Dialog>
      </CardFooter>
    </Card>
  );
}
