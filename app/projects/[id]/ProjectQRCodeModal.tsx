"use client";
import { safeConsole } from "@/lib/safe-console";

import { useState, useRef, useEffect, useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Project } from "@/types";
import Image from "next/image";
import qrcode from "qrcode-generator";
import { Button } from "@/components/ui/button";
import { format, parseISO } from "date-fns";
import { Printer, Lock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatTimeTo12Hour } from "@/lib/utils";
import { useReactToPrint } from "react-to-print";
import { cn } from "@/lib/utils";
import {
  listAttendanceSessions,
  getQrAvailability,
  QR_EARLY_WINDOW_MS,
  QR_PREVIEW_WINDOW_MS,
} from "@/lib/attendance/schedule";
import { createProjectAttendanceQrChallenges } from "./attendance/qr-actions";

interface ProjectQRCodeModalProps {
  project: Project;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function countdown(until: number, now: number) {
  const totalHours = Math.floor((until - now) / 3600000);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return [
    days && `${days} day${days > 1 ? "s" : ""}`,
    hours && `${hours} hour${hours > 1 ? "s" : ""}`,
  ]
    .filter(Boolean)
    .join(" ");
}

export function ProjectQRCodeModal({
  project,
  open,
  onOpenChange,
}: ProjectQRCodeModalProps) {
  const [now, setNow] = useState(Date.now);
  const sessions = useMemo(
    () => (open ? listAttendanceSessions(project) : []),
    [open, project],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [attendanceChallenges, setAttendanceChallenges] = useState<Record<
    string,
    string
  > | null>(null);
  const [requestAttempt, setRequestAttempt] = useState(0);
  const printRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setSelectedId(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      let delay = 60000;
      for (const session of sessions) {
        for (const boundary of [
          session.startsAt - QR_PREVIEW_WINDOW_MS,
          session.startsAt - QR_EARLY_WINDOW_MS,
          session.endsAt,
        ]) {
          if (boundary > time) delay = Math.min(delay, boundary - time);
        }
      }
      timer = setTimeout(tick, delay);
    };
    tick();
    return () => clearTimeout(timer);
  }, [open, sessions]);

  const selectedQRCode =
    sessions.find((s) => s.scheduleId === selectedId) ??
    sessions.find((s) =>
      ["scannable", "preview"].includes(getQrAvailability(s, now)),
    );
  const activeIds = JSON.stringify(
    sessions
      .filter((s) => getQrAvailability(s, now) === "scannable")
      .map((s) => s.scheduleId),
  );
  const handlePrint = useReactToPrint({
    contentRef: printRef,
    documentTitle: `QR Code – ${project.title}`,
  });

  useEffect(() => {
    setAttendanceChallenges(null);
    if (!open || activeIds === "[]") return;

    let cancelled = false;
    const refresh = async () => {
      try {
        const result = await createProjectAttendanceQrChallenges(project.id);
        if (cancelled) return;
        if (result.success) {
          setAttendanceChallenges(result.challenges);
        } else {
          safeConsole.error(
            "Failed to create secure attendance QR codes:",
            result.error,
          );
          setAttendanceChallenges({});
        }
      } catch {
        if (!cancelled) setAttendanceChallenges({});
      }
    };

    void refresh();
    // Long sessions outlive a challenge's 12-hour maximum lifetime.
    const timer = setInterval(refresh, 11 * 60 * 60 * 1000);
    return () => {
      clearInterval(timer);
      cancelled = true;
    };
  }, [open, project.id, activeIds, requestAttempt]);

  const renderAvailabilityBadge = (session: (typeof sessions)[number]) => {
    const availability = getQrAvailability(session, now);
    if (availability === "scannable")
      return <Badge variant="success">Scannable now</Badge>;
    if (availability === "ended")
      return <Badge variant="neutral">Session ended</Badge>;
    const preview = availability === "preview";
    const until =
      session.startsAt - (preview ? QR_EARLY_WINDOW_MS : QR_PREVIEW_WINDOW_MS);
    const remaining = countdown(until, now);
    return (
      <Badge variant={preview ? "info" : "secondary"}>
        {preview ? "Scannable" : "Visible"}{" "}
        {remaining ? `in ${remaining}` : "soon"}
      </Badge>
    );
  };
  const selectedAvailability =
    selectedQRCode && getQrAvailability(selectedQRCode, now);
  const token =
    selectedQRCode &&
    selectedAvailability === "scannable" &&
    attendanceChallenges?.[selectedQRCode.scheduleId];
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://lets-assist.com";
  const qrUrl = token
    ? `${siteUrl}/attend/${project.id}/prepare?challenge=${encodeURIComponent(token)}`
    : "";
  const qrImage = useMemo(() => {
    if (!qrUrl) return null;
    const qr = qrcode(0, "M");
    qr.addData(qrUrl);
    qr.make();
    // Four pixels per module and a four-module white margin also survive printing.
    return {
      src: qr.createDataURL(4, 16),
      size: (qr.getModuleCount() + 8) * 4,
    };
  }, [qrUrl]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>QR code check-in</DialogTitle>
          <DialogDescription>
            QR codes become visible 1 week before each session starts. They can
            be scanned 2 hours before for check-in, and expire when the session
            ends.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-6 md:grid-cols-2">
          {sessions.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No sessions found for this project
            </p>
          ) : (
            <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border">
              {sessions.map((session) => (
                <li key={session.scheduleId}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(session.scheduleId)}
                    aria-pressed={
                      selectedQRCode?.scheduleId === session.scheduleId
                    }
                    className={cn(
                      "hover:bg-muted/50 focus-visible:ring-ring/50 grid w-full gap-1 px-3 py-2.5 text-left outline-none focus-visible:ring-[3px]",
                      selectedQRCode?.scheduleId === session.scheduleId &&
                        "bg-muted",
                    )}
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span className="text-sm font-medium wrap-break-word">
                        {session.name}
                      </span>
                      {renderAvailabilityBadge(session)}
                    </span>
                    <span className="text-muted-foreground text-sm">
                      {format(parseISO(session.date), "EEEE, MMM d")} ·{" "}
                      {formatTimeTo12Hour(session.startTime)} -{" "}
                      {formatTimeTo12Hour(session.endTime)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex items-start justify-center">
            {selectedQRCode ? (
              <div
                ref={printRef}
                className={cn(
                  "min-w-0 max-w-full rounded-xl border p-3",
                  qrImage ? "bg-white" : "bg-muted/50",
                )}
              >
                {qrImage ? (
                  <Image
                    src={qrImage.src}
                    width={qrImage.size}
                    height={qrImage.size}
                    alt="Scan to check in to this session"
                    unoptimized
                    className="h-auto max-w-full [image-rendering:pixelated]"
                  />
                ) : selectedAvailability === "scannable" &&
                  attendanceChallenges !== null ? (
                  <div className="flex size-45 flex-col items-center justify-center gap-3 p-4 text-center">
                    <p role="alert" className="text-sm">
                      Couldn’t load this QR code.
                    </p>
                    <Button
                      variant="outline"
                      onClick={() =>
                        setRequestAttempt((attempt) => attempt + 1)
                      }
                    >
                      Retry QR code
                    </Button>
                  </div>
                ) : (
                  <div className="text-muted-foreground flex size-45 flex-col items-center justify-center gap-3 p-4 text-center">
                    <Lock className="size-6" aria-hidden="true" />
                    <p className="text-sm">
                      {selectedAvailability === "scannable"
                        ? "Securing QR code..."
                        : selectedAvailability === "upcoming"
                          ? "Will be visible 1 week before"
                          : selectedAvailability === "preview"
                            ? "Visible but scannable 2 hours before"
                            : "Session ended"}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground flex size-45 items-center justify-center rounded-xl border border-dashed p-4 text-center text-sm">
                Select a session to preview QR
              </p>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button
            type="button"
            onClick={() => {
              void handlePrint();
            }}
            disabled={!qrImage}
          >
            <Printer data-icon="inline-start" aria-hidden="true" />
            Print QR code
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
