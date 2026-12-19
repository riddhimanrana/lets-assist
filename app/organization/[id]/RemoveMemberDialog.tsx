"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

import type { RemovingMember } from "./use-member-actions";

export function RemoveMemberDialog({
  member,
  processing,
  onCancel,
  onConfirm,
}: {
  member: RemovingMember | null;
  processing: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog
      open={!!member}
      onOpenChange={(open) => {
        if (!open && !processing) onCancel();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            Remove {member?.name}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            They’ll lose member access to this organization. Signing in with a
            matching email domain won’t automatically add them back.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={processing}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={onConfirm}
            disabled={processing}
          >
            {processing ? "Removing..." : "Remove member"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
