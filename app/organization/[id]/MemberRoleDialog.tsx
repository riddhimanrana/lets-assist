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
import { MEMBER_ROLE_LABELS } from "./members-shared";
import type { PendingRoleChange } from "./use-member-actions";

const access: Record<PendingRoleChange["role"], string> = {
  admin:
    "Admins can change organization settings, manage members and plugins, and export the member directory.",
  staff:
    "Staff can view member hours and contact details and manage projects that allow staff access.",
  member:
    "Members can volunteer with the organization. They lose access to staff and admin tools.",
};

export function MemberRoleDialog({
  change,
  processing,
  onCancel,
  onConfirm,
}: {
  change: PendingRoleChange | null;
  processing: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!change) return null;
  const role = MEMBER_ROLE_LABELS[change.role];
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !processing) onCancel();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            Change {change.name}’s role to {role}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {access[change.role]} Role permissions apply only while membership
            is active.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={processing}>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} disabled={processing}>
            {processing ? "Saving…" : "Change role"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
