"use client";

import { useRef, useState } from "react";
import { CalendarDays, LayoutTemplate, TreePine, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  projectTemplates,
  type ProjectTemplate,
} from "@/lib/projects/project-templates";
import { formatTimeTo12Hour } from "@/lib/utils";

const types = {
  oneTime: { icon: TreePine, label: "Single event" },
  sameDayMultiArea: { icon: Users, label: "Multi-role event" },
  multiDay: { icon: CalendarDays, label: "Multiple days" },
};

function TemplatePreview({ template }: { template: ProjectTemplate }) {
  const days =
    template.eventType === "oneTime"
      ? [[{ ...template.shift, name: "All volunteers" }]]
      : template.eventType === "multiDay"
        ? template.days
        : [template.roles];

  return (
    <div className="grid min-w-0 gap-3" aria-live="polite" aria-atomic="true">
      <div>
        <h3 className="text-base font-semibold">{template.title}</h3>
        <p className="text-muted-foreground mt-1 leading-relaxed">
          {template.description}
        </p>
      </div>
      {days.map((day, i) => (
        <div key={i}>
          {days.length > 1 && <p className="mb-1 font-medium">Day {i + 1}</p>}
          <ul className="divide-y rounded-lg border px-3">
            {day.map((slot) => (
              <li
                key={slot.name}
                className="flex items-center justify-between gap-2 py-2"
              >
                <div>
                  <div className="font-medium">{slot.name}</div>
                  <div className="text-muted-foreground text-xs tabular-nums">
                    {formatTimeTo12Hour(slot.startTime)} –{" "}
                    {formatTimeTo12Hour(slot.endTime)}
                  </div>
                </div>
                <span className="shrink-0 text-sm tabular-nums">
                  {slot.volunteers} spots
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function ProjectTemplates({
  canApply,
  onApply,
}: {
  canApply: boolean;
  onApply: (template: ProjectTemplate) => void;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<ProjectTemplate>(
    projectTemplates[0],
  );
  const applied = useRef(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) applied.current = false;
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button variant="outline" type="button" />}>
        <LayoutTemplate aria-hidden="true" data-icon="inline-start" />
        Templates
      </DialogTrigger>
      <DialogContent
        className="gap-5 p-5 sm:max-w-2xl sm:p-6"
        finalFocus={() =>
          applied.current ? document.getElementById("title") : true
        }
      >
        <DialogHeader>
          <DialogTitle className="pr-7 text-lg">Project templates</DialogTitle>
          <DialogDescription>
            Start with a suggested schedule. You can edit every detail before
            publishing.
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-5 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <div
            className="grid content-start gap-2"
            role="group"
            aria-label="Choose a template"
          >
            {projectTemplates.map((template) => {
              const { icon: Icon, label } = types[template.eventType];
              return (
                <button
                  type="button"
                  key={template.eventType}
                  aria-pressed={selected === template}
                  onClick={() => setSelected(template)}
                  className="hover:bg-muted/60 aria-pressed:border-primary aria-pressed:bg-primary/5 focus-visible:ring-ring flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border p-3 text-left outline-none focus-visible:ring-2"
                >
                  <Icon className="size-5 shrink-0" aria-hidden="true" />
                  <span className="grid gap-0.5 font-medium">
                    {template.title}
                    <span className="text-muted-foreground text-xs font-normal">
                      {label}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <TemplatePreview template={selected} />
        </div>
        <p className="text-muted-foreground leading-relaxed">
          {canApply
            ? "Add your location and dates next. Your project will autosave as a draft."
            : "You can preview these examples here. Start a blank project to use a template without overwriting your work."}
        </p>
        <DialogFooter className="bg-background sticky -bottom-5 -mx-5 -mb-5 flex-row justify-end border-t p-4 sm:-bottom-6 sm:-mx-6 sm:-mb-6">
          <DialogClose render={<Button type="button" variant="outline" />}>
            {canApply ? "Cancel" : "Back to project"}
          </DialogClose>
          {canApply && (
            <Button
              type="button"
              onClick={() => {
                onApply(selected);
                applied.current = true;
                setOpen(false);
              }}
            >
              Use template
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
