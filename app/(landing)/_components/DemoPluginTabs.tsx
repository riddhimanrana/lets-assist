"use client";
import { useState } from "react";
import { CheckCircle2, Clock3 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { formatShiftRange } from "@/lib/projects/project-shifts";
import {
  DEFAULT_PROJECT_TIMEZONE,
  scheduleWindow,
} from "@/lib/projects/schedule-time";
import type { Project } from "@/types";
import { examplePlugins } from "./DemoPluginMarketplace";

export function CityApiSyncPluginTab({
  project,
  updated,
}: {
  project: Project;
  updated: boolean;
}) {
  const [moved, setMoved] = useState(false);
  const target = project.schedule.oneTime;
  if (!target) return null;
  const zone = project.project_timezone || DEFAULT_PROJECT_TIMEZONE;
  const proposed = scheduleWindow(
    target.date,
    moved ? "10:00" : target.startTime,
    target.endTime,
    zone,
  );
  const permit = scheduleWindow(target.date, "10:00", "13:00", zone);
  if (!proposed || !permit) return null;
  const early = Math.round(
    (permit.start.getTime() - proposed.start.getTime()) / 60000,
  );
  return (
    <section
      className="grid min-w-0 gap-4 rounded-xl border p-4 sm:p-6"
      aria-label="Permit review example"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold">{examplePlugins.city.title}</h3>
        <Badge variant="outline">Fictional plugin</Badge>
      </div>
      <p className="text-muted-foreground text-sm">
        Check a sample park permit against {project.title}. Try adjusting the
        draft time here. No city connection or published event is involved.
      </p>
      <dl className={updated ? "grid gap-3 sm:grid-cols-2" : "grid gap-3"}>
        {(
          [
            ["Park permit", permit],
            ["Draft volunteer shift", proposed],
          ] as const
        ).map(([title, window]) => (
          <div key={title} className="rounded-lg border p-3">
            <dt className="text-muted-foreground text-xs">{title}</dt>
            <dd className="mt-1 text-sm font-medium">
              {formatShiftRange(window.start, window.end, zone)}
            </dd>
          </div>
        ))}
      </dl>
      <p role="status" className="flex items-start gap-2 text-sm">
        {early > 0 ? (
          <>
            <Clock3 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            Volunteers would arrive {early} minutes before the permit starts.
          </>
        ) : (
          <>
            <CheckCircle2
              aria-hidden="true"
              className="text-success mt-0.5 size-4 shrink-0"
            />
            The draft shift fits inside the permit window.
          </>
        )}
      </p>
      <Button
        variant={moved ? "outline" : "default"}
        className="w-fit"
        onClick={() => setMoved(!moved)}
      >
        {moved ? "Undo draft change" : "Start draft at 10 AM"}
      </Button>
    </section>
  );
}

const tasks = [
  "Introduce the coordinator",
  "Walk through the meeting point",
  "Show how to check out",
];
export function OrientationPluginTab() {
  const [done, setDone] = useState<string[]>([]);
  return (
    <section
      className="grid gap-3 rounded-xl border p-4 sm:p-6"
      aria-label="Orientation example"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold">
          {examplePlugins.welcome.title}
        </h3>
        <Badge variant="outline">Fictional plugin</Badge>
      </div>
      <p className="text-muted-foreground text-sm">
        Try the welcome checklist with a sample volunteer. Nothing is saved to
        an account.
      </p>
      <p role="status" className="text-sm font-medium">
        {done.length} of {tasks.length} steps complete
      </p>
      <div className="divide-y rounded-lg border">
        {tasks.map((task) => (
          <label
            key={task}
            className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-3 text-sm"
          >
            <Checkbox
              checked={done.includes(task)}
              onCheckedChange={(checked) =>
                setDone((current) =>
                  checked
                    ? [...new Set([...current, task])]
                    : current.filter((value) => value !== task),
                )
              }
            />
            {task}
          </label>
        ))}
      </div>
      <Button
        variant="outline"
        className="w-fit"
        disabled={!done.length}
        onClick={() => setDone([])}
      >
        Reset checklist
      </Button>
    </section>
  );
}
