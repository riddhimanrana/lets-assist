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
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { OutsideTimeChoice } from "./useReviewBatch";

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
  onConfirm: (choice: OutsideTimeChoice) => void;
}) {
  const [reason, setReason] = useState("Arrived early or stayed late");
  const [outsideTime, setOutsideTime] = useState<"reason" | "trim">("reason");
  const hasOutside = outsideCount > 0;
  const needsReason = hasOutside && outsideTime === "reason";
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
        {hasOutside && (
          <FieldSet>
            <FieldLegend variant="label">
              {lines(outsideCount)} started before or ended after {sessionLabel}
            </FieldLegend>
            <RadioGroup
              value={outsideTime}
              onValueChange={(value) =>
                setOutsideTime(value as "reason" | "trim")
              }
              aria-label="Time outside the session"
              disabled={busy}
            >
              <FieldLabel htmlFor="outside-time-reason">
                <Field orientation="horizontal">
                  <RadioGroupItem value="reason" id="outside-time-reason" />
                  <FieldContent>
                    <FieldTitle>Count the written times</FieldTitle>
                    <FieldDescription>
                      Keep the times as written, with a reason on record.
                    </FieldDescription>
                  </FieldContent>
                </Field>
              </FieldLabel>
              <FieldLabel htmlFor="outside-time-trim">
                <Field orientation="horizontal">
                  <RadioGroupItem value="trim" id="outside-time-trim" />
                  <FieldContent>
                    <FieldTitle>Count only the scheduled time</FieldTitle>
                    <FieldDescription>
                      Times before the start or after the end are trimmed, so no
                      one is credited for more than the session.
                    </FieldDescription>
                  </FieldContent>
                </Field>
              </FieldLabel>
            </RadioGroup>
            {needsReason && (
              <Field>
                <FieldLabel htmlFor="bulk-time-reason">Reason</FieldLabel>
                <Input
                  id="bulk-time-reason"
                  value={reason}
                  maxLength={200}
                  disabled={busy}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>
            )}
          </FieldSet>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            disabled={busy || (needsReason && reason.trim().length === 0)}
            onClick={() =>
              onConfirm(
                outsideTime === "trim"
                  ? { kind: "trim" }
                  : { kind: "reason", reason: reason.trim() },
              )
            }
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
