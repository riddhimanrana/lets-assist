"use client";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useOrganizationPreview } from "@/components/organization/organization-preview";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { ProjectStatusBadge } from "@/components/ui/status-badge";
import { formatHoursDuration } from "@/lib/format/hours";
import { formatShiftRange } from "@/lib/projects/project-shifts";
import {
  scheduleWindow,
  DEFAULT_PROJECT_TIMEZONE,
} from "@/lib/projects/schedule-time";
import type { Project } from "@/types";
import type { DemoProjectTotal } from "./organization-demo-data";

export function DemoProjectHours({
  projects,
}: {
  projects: DemoProjectTotal[];
}) {
  const navigation = useOrganizationPreview();
  if (!navigation || !projects.length) return null;
  const max = Math.max(...projects.map((row) => row.hours), 1);
  return (
    <div className="mt-4 border-t pt-4">
      <h5 className="text-sm font-semibold">Top projects by volunteer hours</h5>
      <ul className="mt-2 grid gap-1">
        {projects.slice(0, 3).map((row) => (
          <li key={row.id}>
            <button
              type="button"
              className="hover:bg-muted focus-visible:ring-ring group grid w-full min-w-0 gap-1.5 rounded-md px-1.5 py-2 text-left text-sm focus-visible:ring-2"
              onClick={() => navigation.openProject(row.id)}
            >
              <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="flex items-center gap-1 group-hover:underline">
                  {row.title}
                  <ArrowUpRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0"
                  />
                </span>
                <span className="font-medium tabular-nums">
                  {formatHoursDuration(row.hours)}
                </span>
              </span>
              <span
                aria-hidden="true"
                className="bg-muted h-1.5 overflow-hidden rounded-full"
              >
                <span
                  className="bg-primary block h-full rounded-full"
                  style={{ width: `${(100 * row.hours) / max}%` }}
                />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DemoProjectDetails({
  project,
  totals,
  onClose,
}: {
  project?: Project;
  totals?: DemoProjectTotal;
  onClose: () => void;
}) {
  const slot = project?.schedule.oneTime;
  if (!project || !slot) return null;
  const zone = project.project_timezone || DEFAULT_PROJECT_TIMEZONE;
  const window = scheduleWindow(slot.date, slot.startTime, slot.endTime, zone);
  const details = [
    [
      "Shift",
      window
        ? formatShiftRange(window.start, window.end, zone)
        : "Review schedule",
    ],
    ["Meeting point", project.location],
    ["Capacity", slot.volunteers + " volunteers"],
    [
      "Waiver",
      project.waiver_required
        ? "Digital signature required"
        : "No waiver required",
    ],
    ...(totals
      ? [
          ["Volunteers who attended", String(totals.count)],
          ["Verified hours", formatHoursDuration(totals.hours)],
        ]
      : []),
  ];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
            Sample project
            <ProjectStatusBadge status={project.status} />
          </div>
          <DialogTitle>{project.title}</DialogTitle>
          <DialogDescription>{project.description}</DialogDescription>
        </DialogHeader>
        <dl className="divide-y border-y">
          {details.map(([label, value]) => (
            <div
              key={label}
              className="grid gap-x-3 gap-y-1 py-2.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]"
            >
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium sm:text-right">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-muted-foreground text-sm">
          {totals
            ? "The total is the sum of approved time for each person who attended. You can explore individual records in Members."
            : "This example is for practice. Browse live projects to find a shift you can join."}
        </p>
        <DialogFooter>
          <Link
            className={buttonVariants({ variant: "outline" })}
            prefetch={false}
            href="/projects"
          >
            Find a project
          </Link>
          <Link
            className={buttonVariants()}
            prefetch={false}
            href="/projects/create"
          >
            Start a project
          </Link>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
