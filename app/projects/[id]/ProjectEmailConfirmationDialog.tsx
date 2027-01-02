"use client";

import type { GuestSlotResult } from "./useProjectSignupSubmit";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function GuestSignupResults({
  outcomes,
}: {
  outcomes: GuestSlotResult[];
}) {
  return (
    <ul className="mt-2 grid gap-2 text-sm wrap-anywhere">
      {outcomes.map(({ scheduleId, title, detail }) => (
        <li key={scheduleId}>
          <span className="block font-medium">{title}</span>
          <span className="text-muted-foreground">{detail}</span>
        </li>
      ))}
    </ul>
  );
}

/** Shown after a signup that still needs its emailed confirmation link. */
export function ProjectEmailConfirmationDialog({
  open,
  outcomes = [],
  confirmationEmailAccepted,
  onOpenChange,
  onCopyLink,
}: {
  open: boolean;
  outcomes?: GuestSlotResult[];
  confirmationEmailAccepted: boolean;
  onOpenChange: (open: boolean) => void;
  onCopyLink: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {confirmationEmailAccepted
              ? "Check your email"
              : "Confirm your signup"}
          </DialogTitle>
          <DialogDescription>
            {confirmationEmailAccepted
              ? "A confirmation email has been sent. Open its link to finish signing up for this project."
              : "Your signup is saved, but email delivery could not be confirmed. Check your inbox or request a new confirmation link from this project."}
          </DialogDescription>
        </DialogHeader>
        {outcomes.length > 0 && <GuestSignupResults outcomes={outcomes} />}
        <div className="grid gap-2 text-sm">
          <p className="font-medium">Don&apos;t see the email?</p>
          <ul className="text-muted-foreground list-disc space-y-1 pl-5">
            <li>Check your spam or junk folder</li>
            <li>Make sure you entered your email correctly</li>
            <li>Wait a few minutes for it to arrive</li>
          </ul>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={onCopyLink}>Copy project link</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
