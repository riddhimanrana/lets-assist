"use client";
import { useMemo } from "react";
import { Copy, Mail } from "lucide-react";
import { toast } from "sonner";
import { copyToClipboard } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogHeader,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { volunteerContact } from "./volunteer-contact";
import type { OrganizerSignup } from "./signups-format";

export function VolunteerContactDialog({
  signups,
  title,
  onClose,
}: {
  signups: OrganizerSignup[];
  title: string;
  onClose: () => void;
}) {
  const { recipients, skipped, duplicates, href } = useMemo(
    () => volunteerContact(signups, title),
    [signups, title],
  );
  async function copy() {
    const copied = await copyToClipboard(recipients.join(", "));
    if (copied)
      toast.success("Paste the addresses into Bcc to keep them private.");
    else
      toast.error(
        "Couldn’t copy. Check your clipboard permissions and try again.",
      );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Contact volunteers</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {title}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <p className="font-medium tabular-nums">
            {recipients.length} unique{" "}
            {recipients.length === 1 ? "recipient" : "recipients"} from{" "}
            {signups.length} matching{" "}
            {signups.length === 1 ? "signup" : "signups"}
          </p>
          <p className="text-muted-foreground text-sm">
            Includes approved and attended signups across every page of these
            results. Guests need a confirmed email address.
          </p>
          {(skipped > 0 || duplicates > 0) && (
            <p className="text-muted-foreground text-sm">
              {skipped} ineligible or missing a valid address · {duplicates}{" "}
              duplicate {duplicates === 1 ? "address" : "addresses"}
            </p>
          )}
          {recipients.length > 0 ? (
            <p className="text-sm">
              {!href &&
                "The list is too long for an email link. Copy the addresses instead. "}
              Use Bcc to keep addresses private. Review the recipients in your
              email app before sending.
            </p>
          ) : (
            <p className="text-sm">
              Try changing your search or filters to find volunteers you can
              email.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {recipients.length ? "Cancel" : "Close"}
          </Button>
          {recipients.length > 0 && (
            <Button variant={href ? "outline" : "default"} onClick={copy}>
              <Copy aria-hidden="true" />
              Copy Bcc
            </Button>
          )}
          {href && (
            <a className={buttonVariants()} href={href}>
              <Mail aria-hidden="true" />
              Open email draft
            </a>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
