"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

function lines(count: number) {
  return `${count} line${count === 1 ? "" : "s"}`;
}

/** The organizer's explicit confirmation of every line that read cleanly. */
export function ConfirmCleanDialog({
  open,
  count,
  outsideCount,
  sessionLabel,
  assumedCount,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  count: number;
  /** Lines whose actual times start before or end after the session. */
  outsideCount: number;
  sessionLabel: string;
  /** Lines where AM or PM was placed from the session hours. */
  assumedCount: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (reason: string | null) => void;
}) {
  const [reason, setReason] = useState("Arrived early or stayed late");
  const needsReason = outsideCount > 0;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Confirm {lines(count)}</DialogTitle>
          <DialogDescription>
            Each of these matches one person on the list, and both times were
            read clearly. Confirming means you are satisfied they are right.
            Nothing is saved until you press Save, and you can still edit any
            line.
          </DialogDescription>
        </DialogHeader>
        {assumedCount > 0 && (
          <p className="text-muted-foreground text-sm">
            {lines(assumedCount)} had no AM or PM written. Those times were
            placed using the session hours ({sessionLabel}).
          </p>
        )}
        {needsReason && (
          <Field>
            <FieldLabel htmlFor="bulk-time-reason">
              Reason for times outside {sessionLabel}
            </FieldLabel>
            <Input
              id="bulk-time-reason"
              value={reason}
              maxLength={200}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
            />
            <FieldDescription>
              {lines(outsideCount)} started before or ended after the scheduled
              session. The written times are kept as they are, with this reason
              on record.
            </FieldDescription>
          </Field>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            disabled={busy || (needsReason && reason.trim().length === 0)}
            onClick={() => onConfirm(needsReason ? reason.trim() : null)}
          >
            {busy ? "Confirming…" : `Confirm ${lines(count)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** An explicit choice to end unfinished visits at the session's end. */
export function FillTimeOutDialog({
  open,
  count,
  endLabel,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  count: number;
  endLabel: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Set {count} missing times out</DialogTitle>
          <DialogDescription>
            {count === 1 ? "One person" : `${count} people`} wrote a time in but
            no time out. This sets{" "}
            {count === 1 ? "their time out" : "each time out"} to {endLabel},
            the end of the session, so their hours can be counted. You can
            change any of them afterwards.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={onConfirm}>
            {busy ? "Updating…" : `Set to ${endLabel}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
