"use client";

import Link from "next/link";
import { Mail } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import type { Organization } from "@/types";
import { JoinCodePanel } from "./JoinCodePanel";

interface JoinCodeDialogProps {
  organization: Organization;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function JoinCodeDialog({
  organization,
  open,
  onOpenChange,
}: JoinCodeDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Invite members</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            Anyone with this code can join {organization.name} as a member. For
            individual invites or staff access, use email.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <JoinCodePanel
            key={organization.id}
            organizationId={organization.id}
            organizationName={organization.name}
          />
        )}
        <DialogFooter className="sm:justify-between">
          <Link
            className={buttonVariants({ variant: "outline" })}
            href={`/organization/${organization.username || organization.id}/settings?section=invitations`}
          >
            <Mail aria-hidden="true" data-icon="inline-start" />
            Invite by email
          </Link>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
