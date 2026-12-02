"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Printer, ScanLine } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useHydrated } from "@/hooks/useHydrated";
import type {
  AttendanceGroupField,
  AttendancePrintSession,
  AttendancePrintSheet,
  AttendanceRosterPreview,
} from "@/lib/attendance/print-types";
import {
  ATTENDANCE_SHEET_GEOMETRY,
  DEFAULT_ATTENDANCE_SHEET_OPTIONS,
  attendanceSheetCode,
  layoutAttendanceSheet,
  type AttendanceSheetOptions,
  type AttendanceSheetPerson,
} from "@/lib/attendance/sheet-layout";
import { PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE } from "@/lib/ai/paper-signup-schema";
import { ProjectToolBreadcrumb } from "../ProjectToolBreadcrumb";
import { createAttendancePrintSheets } from "./actions";
import {
  PrintableAttendanceSheets,
  type PrintableSheet,
} from "./PrintableAttendanceSheets";
import { SheetOptionsPanel } from "./SheetOptionsPanel";
import "./print.css";

const MM_TO_PX = 96 / 25.4;
const FALLBACK_ORIGIN = "https://lets-assist.com";

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function AttendanceSheetClient({
  projectId,
  projectTitle,
  timezone,
  sessions,
  roster,
  groupFields,
}: {
  projectId: string;
  projectTitle: string;
  timezone: string;
  sessions: AttendancePrintSession[];
  roster: AttendanceRosterPreview;
  groupFields: AttendanceGroupField[];
}) {
  const hydrated = useHydrated();
  const everyoneSignedUp = Object.values(roster).reduce(
    (total, people) => total + people.length,
    0,
  );
  const [options, setOptions] = useState<AttendanceSheetOptions>(() => ({
    ...DEFAULT_ATTENDANCE_SHEET_OPTIONS,
    style: everyoneSignedUp > 0 ? "roster" : "blank",
  }));
  const [selected, setSelected] = useState<string[]>(
    sessions.length === 1 ? [sessions[0].id] : [],
  );
  const [groupFieldKey, setGroupFieldKey] = useState("");
  const [prepared, setPrepared] = useState<AttendancePrintSheet[] | null>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [printQueued, setPrintQueued] = useState(false);
  // A callback ref, so the fit is measured whenever the preview mounts. With
  // several sessions it only mounts once one is picked.
  const [previewFrame, setPreviewFrame] = useState<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);

  const paperWidthPx =
    ATTENDANCE_SHEET_GEOMETRY.paperWidthMm[options.paper] * MM_TO_PX;
  useEffect(() => {
    const frame = previewFrame;
    if (!frame) return;
    const fit = () =>
      setZoom(Math.min(1, Math.max(0.2, frame.clientWidth / paperWidthPx)));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [previewFrame, paperWidthPx]);

  // Printing waits for React to paint the prepared sheets and their QR codes.
  useEffect(() => {
    if (!printQueued || !prepared) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        setPrintQueued(false);
        window.print();
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [printQueued, prepared]);

  const groupField = groupFields.find((field) => field.key === groupFieldKey);
  const origin = hydrated ? window.location.origin : FALLBACK_ORIGIN;

  const sheets = useMemo<PrintableSheet[]>(() => {
    const preferred = groupField?.options ?? [];
    if (prepared)
      return prepared.map((sheet) => ({
        key: sheet.sheetReference,
        code: attendanceSheetCode(sheet.sheetReference),
        scanUrl: `${origin}/projects/${projectId}/paper-signups?sheet=${sheet.sheetReference}`,
        projectTitle: sheet.projectTitle,
        sessionLabel: sheet.sessionLabel,
        timezone: sheet.timezone,
        startsAt: sheet.startsAt,
        endsAt: sheet.endsAt,
        layout: layoutAttendanceSheet(
          sheet.rows
            .filter((row) => row.rowKind === "signup")
            .map<AttendanceSheetPerson>((row) => ({
              name: row.name,
              group: row.group,
            })),
          options,
          preferred,
        ),
      }));
    return sessions
      .filter((session) => selected.includes(session.id))
      .map((session) => ({
        key: `preview-${session.id}`,
        code: null,
        scanUrl: `${origin}/projects/${projectId}/paper-signups?mode=scan`,
        projectTitle,
        sessionLabel: session.label,
        timezone,
        startsAt: session.startsAt,
        endsAt: session.endsAt,
        layout: layoutAttendanceSheet(
          (roster[session.id] ?? []).map<AttendanceSheetPerson>((person) => ({
            name: person.name,
            group: groupFieldKey ? person.groups[groupFieldKey] : "",
          })),
          options,
          preferred,
        ),
      }));
  }, [
    prepared,
    sessions,
    selected,
    roster,
    options,
    groupField,
    groupFieldKey,
    origin,
    projectId,
    projectTitle,
    timezone,
  ]);

  const pageCount = sheets.reduce(
    (total, sheet) => total + sheet.layout.pages.length,
    0,
  );
  const nameLines = sheets.reduce(
    (total, sheet) => total + sheet.layout.nameLines,
    0,
  );
  const blankLines = sheets.reduce(
    (total, sheet) => total + sheet.layout.blankLines,
    0,
  );
  const selectedSignups = selected.reduce(
    (total, id) => total + (roster[id]?.length ?? 0),
    0,
  );
  const rosterIsEmpty =
    options.style === "roster" && selected.length > 0 && selectedSignups === 0;

  /** Changes that alter who is on the sheet need a freshly prepared snapshot. */
  function resetPrepared() {
    setPrepared(null);
    setError(null);
    setRequestId(crypto.randomUUID());
  }

  async function print() {
    if (prepared) {
      window.print();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await createAttendancePrintSheets({
        projectId,
        requestId,
        // Project order, so the printed stack matches the preview.
        scheduleIds: sessions
          .map((session) => session.id)
          .filter((id) => selected.includes(id)),
        blankRows: options.style === "roster" ? options.walkInLines : 0,
        continuationRows: 0,
        ...(options.grouped && groupFieldKey ? { groupFieldKey } : {}),
      });
      if ("error" in result) setError(result.error);
      else {
        setPrepared(result.sheets);
        setRequestId(crypto.randomUUID());
        setPrintQueued(true);
      }
    } catch {
      setError("Could not prepare the sheets. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const paperLabel = options.paper === "letter" ? "US Letter" : "A4";
  const scanBatches = Math.ceil(pageCount / PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE);

  return (
    <div
      className="attendance-sheet-root"
      data-hydrated={hydrated}
      data-prepared={prepared ? "true" : "false"}
    >
      <style>{`@page { size: ${options.paper === "a4" ? "A4" : "letter"} portrait; margin: ${ATTENDANCE_SHEET_GEOMETRY.marginMm}mm; }`}</style>
      <div className="attendance-sheet-layout mx-auto grid max-w-screen-2xl gap-6 px-4 py-6 sm:px-6">
        <div className="attendance-print-controls">
          <PageHeader
            breadcrumb={
              <ProjectToolBreadcrumb
                projectId={projectId}
                projectTitle={projectTitle}
                current="Attendance sheets"
              />
            }
            title="Attendance sheets"
            description="Print a sign-in sheet for the event. Afterwards, photograph the pages and Let’s Assist reads the times for you to check."
            actions={
              <>
                <Button
                  variant="outline"
                  render={
                    <Link
                      href={`/projects/${projectId}/paper-signups?mode=scan`}
                    />
                  }
                >
                  <ScanLine data-icon="inline-start" aria-hidden="true" />
                  Scan completed sheets
                </Button>
                <Button
                  onClick={print}
                  disabled={
                    !hydrated ||
                    busy ||
                    selected.length === 0 ||
                    pageCount === 0
                  }
                >
                  <Printer data-icon="inline-start" aria-hidden="true" />
                  {busy
                    ? "Preparing…"
                    : prepared
                      ? "Print again"
                      : error
                        ? "Try again"
                        : `Print ${plural(pageCount, "page")}`}
                </Button>
              </>
            }
          />
        </div>
        <div className="attendance-sheet-layout grid items-start gap-6 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
          <Card className="attendance-print-controls lg:sticky lg:top-20">
            <CardHeader>
              <CardTitle>
                <h2>Set up the sheet</h2>
              </CardTitle>
              <CardDescription>
                The preview updates as you choose. Nothing prints until you
                press Print.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              <SheetOptionsPanel
                disabled={busy || !hydrated}
                sessions={sessions}
                sessionCounts={Object.fromEntries(
                  sessions.map((session) => [
                    session.id,
                    roster[session.id]?.length ?? 0,
                  ]),
                )}
                timezone={timezone}
                selected={selected}
                onSelectedChange={(next) => {
                  setSelected(next);
                  resetPrepared();
                }}
                groupFields={groupFields}
                groupFieldKey={groupFieldKey}
                onGroupFieldChange={(key) => {
                  setGroupFieldKey(key);
                  setOptions((current) => ({
                    ...current,
                    grouped: key !== "",
                  }));
                  resetPrepared();
                }}
                options={options}
                onOptionsChange={(patch) => {
                  setOptions((current) => ({ ...current, ...patch }));
                  // Walk-in lines are recorded with the snapshot.
                  if ("style" in patch || "walkInLines" in patch)
                    resetPrepared();
                }}
              />
              {error && (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          <div className="attendance-sheet-preview grid min-w-0 gap-3">
            <div className="attendance-print-controls flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold">Preview</h2>
                <Badge variant={prepared ? "success" : "neutral"}>
                  {prepared ? "Ready to print" : "Not printed yet"}
                </Badge>
              </div>
              <p className="text-muted-foreground text-sm" role="status">
                {sessions.length === 0
                  ? "No sessions to print"
                  : selected.length === 0
                    ? "Choose a session"
                    : [
                        plural(pageCount, "page"),
                        nameLines > 0 ? plural(nameLines, "name") : null,
                        blankLines > 0
                          ? plural(blankLines, "blank line")
                          : null,
                        paperLabel,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
              </p>
            </div>
            {rosterIsEmpty && (
              <Alert variant="info" className="attendance-print-controls">
                <AlertTitle>Nobody has signed up yet</AlertTitle>
                <AlertDescription>
                  A printed-name sheet will only have blank lines for now. Come
                  back after people sign up, or print blank sign-in lines
                  instead.
                </AlertDescription>
              </Alert>
            )}
            {prepared && (
              <Alert variant="success" className="attendance-print-controls">
                <AlertTitle>
                  Print at 100% scale on {paperLabel}, portrait
                </AlertTitle>
                <AlertDescription>
                  Turn off browser headers and footers, or choose Save as PDF.
                  {scanBatches > 1
                    ? ` After the event, photograph up to ${PAPER_SCAN_MAX_PHOTOS_PER_CAPTURE} pages at a time (${plural(scanBatches, "round")}).`
                    : " After the event, scan the QR code on any page to start reading the sheets."}
                </AlertDescription>
              </Alert>
            )}
            <div className="attendance-sheet-preview-frame bg-muted/50 overflow-hidden rounded-lg border p-3 sm:p-4">
              {sheets.length === 0 ? (
                <p className="text-muted-foreground attendance-print-controls px-2 py-16 text-center text-sm">
                  {sessions.length === 0
                    ? "This project has no sessions that can be printed."
                    : "Choose at least one session to see its sheet."}
                </p>
              ) : (
                <div ref={setPreviewFrame} className="attendance-sheet-zoom">
                  <div className="attendance-sheet-zoom" style={{ zoom }}>
                    <PrintableAttendanceSheets
                      sheets={sheets}
                      options={options}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
