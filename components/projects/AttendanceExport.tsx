"use client";

import { useId, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { DatePicker } from "@/components/ui/date-picker";
import { Field, FieldLabel } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import {
  attendanceExportFilename,
  type AttendanceExportFormat,
} from "@/lib/projects/attendance-export";

const SCOPE_NOTE =
  "Includes guests and volunteers outside the organization. Dates use each project's timezone.";
const SUMMARY_NOTE =
  "The hours summary lists each person's total as decimal hours, for entering into another system or a spreadsheet.";

const FORMATS: ReadonlyArray<{
  format: AttendanceExportFormat;
  label: string;
}> = [
  { format: "csv", label: "Export CSV" },
  { format: "json", label: "Export JSON" },
  { format: "summary", label: "Hours summary" },
];

export function AttendanceExport({
  scope,
  scopeId,
  sessionId,
  sessionLabel,
  projects,
  variant = "card",
}: {
  scope: "project" | "organization";
  scopeId: string;
  sessionId?: string;
  /** Shown in the dialog so the reader knows which sessions are exported. */
  sessionLabel?: string;
  projects?: Array<{ id: string; title: string }>;
  /** `card` sits inline on the page; `dialog` is one Export button that opens the same controls. */
  variant?: "card" | "dialog";
}) {
  const id = useId();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [includeUnpublished, setIncludeUnpublished] = useState(false);
  const [busy, setBusy] = useState(false);
  const [projectId, setProjectId] = useState("");
  async function download(format: AttendanceExportFormat) {
    setBusy(true);
    try {
      const query = new URLSearchParams({
        format,
        includeUnpublished: String(includeUnpublished),
      });
      if (from) query.set("from", from);
      if (to) query.set("to", to);
      if (sessionId && sessionId !== "all") query.set("sessionId", sessionId);
      if (scope === "organization" && projectId)
        query.set("projectId", projectId);
      const response = await fetch(
        `/api/${scope}s/${encodeURIComponent(scopeId)}/hours/export?${query}`,
        { cache: "no-store" },
      );
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || "Export failed");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = attendanceExportFilename(scope, scopeId, format);
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed");
    } finally {
      setBusy(false);
    }
  }

  const projectField =
    scope === "organization" && projects ? (
      <Field className="w-auto max-w-full gap-2">
        <FieldLabel htmlFor={`${id}-project`}>Project</FieldLabel>
        <NativeSelect
          id={`${id}-project`}
          className="max-w-full [&_select]:h-9"
          value={projectId}
          onChange={(event) => setProjectId(event.target.value)}
        >
          <NativeSelectOption value="">
            All organization projects
          </NativeSelectOption>
          {projects.map((project) => (
            <NativeSelectOption key={project.id} value={project.id}>
              {project.title}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
    ) : null;
  // The card keeps its fixed widths; the dialog lets the two dates share a phone row.
  const dateWidth = variant === "card" ? "w-40 gap-2" : "gap-2 sm:w-40";
  const dateFields = (
    <>
      <Field className={dateWidth}>
        <FieldLabel htmlFor={`${id}-from`}>From</FieldLabel>
        <DatePicker
          id={`${id}-from`}
          value={from}
          onChange={setFrom}
          maxDate={to || undefined}
          placeholder="Any date"
        />
      </Field>
      <Field className={dateWidth}>
        <FieldLabel htmlFor={`${id}-to`}>Through</FieldLabel>
        <DatePicker
          id={`${id}-to`}
          value={to}
          onChange={setTo}
          minDate={from || undefined}
          placeholder="Any date"
        />
      </Field>
    </>
  );
  const clearDates =
    from || to ? (
      <Button
        variant="ghost"
        disabled={busy}
        onClick={() => {
          setFrom("");
          setTo("");
        }}
      >
        Clear dates
      </Button>
    ) : null;
  const pendingToggle = (
    <div className="flex items-center gap-2">
      <Checkbox
        id={`${id}-unpublished`}
        checked={includeUnpublished}
        onCheckedChange={(value) => setIncludeUnpublished(value === true)}
      />
      <Label htmlFor={`${id}-unpublished`}>
        Include pending and unresolved attendance without credited hours
      </Label>
    </div>
  );
  const downloads = FORMATS.map(({ format, label }) => (
    <Button
      key={format}
      variant="outline"
      disabled={busy}
      onClick={() => download(format)}
    >
      <Download data-icon="inline-start" />
      {label}
    </Button>
  ));

  if (variant === "dialog")
    return (
      <Dialog>
        <DialogTrigger
          render={
            <Button variant="outline" size="sm">
              <Download data-icon="inline-start" />
              {scope === "organization" ? "Export hours" : "Export"}
            </Button>
          }
        />
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Export volunteer hours</DialogTitle>
            <DialogDescription>
              {sessionLabel ? `${sessionLabel}. ` : ""}
              {SCOPE_NOTE}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            {projectField}
            <div className="grid grid-cols-2 items-end gap-3 sm:flex">
              {dateFields}
              {clearDates}
            </div>
            {pendingToggle}
            <p className="text-muted-foreground text-sm">{SUMMARY_NOTE}</p>
          </div>
          <DialogFooter>{downloads}</DialogFooter>
        </DialogContent>
      </Dialog>
    );

  return (
    <Card
      role="region"
      aria-label="Export volunteer hours"
      className="gap-4 p-4"
    >
      <div className="grid gap-1">
        <h3 className="font-medium">Export volunteer hours</h3>
        <p className="text-muted-foreground text-sm">{SCOPE_NOTE}</p>
        <p className="text-muted-foreground text-sm">{SUMMARY_NOTE}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {projectField}
        {dateFields}
        {downloads}
        {clearDates}
      </div>
      {pendingToggle}
    </Card>
  );
}
