"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
