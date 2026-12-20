"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { JoinCodeForm } from "./join/JoinCodeForm";

interface JoinOrganizationDialogProps {
  trigger?: React.ReactElement | null;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  organizationName?: string;
  organizationId?: string;
}

export function JoinOrganizationDialog({
  trigger,
  open,
  onOpenChange,
  organizationName,
  organizationId,
}: JoinOrganizationDialogProps = {}) {
  const [internalOpen, setInternalOpen] = useState(false);
  function setIsOpen(next: boolean) {
    setInternalOpen(next);
    onOpenChange?.(next);
  }
  return (
    <Dialog open={open ?? internalOpen} onOpenChange={setIsOpen}>
      {trigger === null ? null : (
        <DialogTrigger
          render={trigger ?? <Button variant="outline">Join with code</Button>}
        />
      )}
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">
            Join {organizationName || "an organization"}
          </DialogTitle>
          <DialogDescription>
            Enter the six digits from your organizer or paste their join link.
            You can review the organization before you join.
          </DialogDescription>
        </DialogHeader>
        <JoinCodeForm
          organizationId={organizationId}
          onCancel={() => setIsOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
