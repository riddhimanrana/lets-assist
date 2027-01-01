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
  const [report, setReport] = useState<AttendanceExportFormat>("summary");
  const organizationDialog = scope === "organization" && variant === "dialog";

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
      <Field className="min-w-0 gap-2">
        <FieldLabel htmlFor={`${id}-project`}>Project</FieldLabel>
        <NativeSelect
          id={`${id}-project`}
          className="w-full min-w-0 [&_select]:h-9 [&_select]:truncate"
          value={projectId}
          onChange={(event) => setProjectId(event.target.value)}
        >
          <NativeSelectOption value="">All projects</NativeSelectOption>
          {projects.map((project) => (
            <NativeSelectOption key={project.id} value={project.id}>
              {project.title}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
    ) : null;
  const dateWidth = variant === "card" ? "w-40 gap-2" : "min-w-0 gap-2";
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
      <Label className="leading-snug" htmlFor={`${id}-unpublished`}>
        Include uncredited attendance (pending or unresolved)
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
              {organizationDialog ? "Download hours" : "Export"}
            </Button>
          }
        />
        <DialogContent className="grid-cols-1 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {organizationDialog ? "Download hours" : "Export volunteer hours"}
            </DialogTitle>
            <DialogDescription>
              {sessionLabel ? `${sessionLabel}. ` : ""}
              {organizationDialog
                ? "Includes guests and nonmembers. Dates follow each project's time zone."
                : SCOPE_NOTE}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-4">
            {projectField}
            <div className="grid gap-2">
              <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
                {dateFields}
              </div>
              {clearDates}
            </div>
            {organizationDialog && (
              <Field className="min-w-0 gap-2">
                <FieldLabel htmlFor={`${id}-report`}>Report</FieldLabel>
                <NativeSelect
                  id={`${id}-report`}
                  className="w-full [&_select]:h-9"
                  value={report}
                  onChange={(event) =>
                    setReport(event.target.value as AttendanceExportFormat)
                  }
                >
                  <NativeSelectOption value="summary">
                    Hours summary (CSV)
                  </NativeSelectOption>
                  <NativeSelectOption value="csv">
                    Attendance details (CSV)
                  </NativeSelectOption>
                  <NativeSelectOption value="json">
                    Attendance details (JSON)
                  </NativeSelectOption>
                </NativeSelect>
              </Field>
            )}
            {pendingToggle}
            {!organizationDialog && (
              <p className="text-muted-foreground text-sm">{SUMMARY_NOTE}</p>
            )}
          </div>
          <DialogFooter>
            {organizationDialog ? (
              <Button disabled={busy} onClick={() => download(report)}>
                <Download data-icon="inline-start" aria-hidden="true" />
                {busy
                  ? "Preparing file…"
                  : report === "json"
                    ? "Download JSON"
                    : "Download CSV"}
              </Button>
            ) : (
              downloads
            )}
          </DialogFooter>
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
