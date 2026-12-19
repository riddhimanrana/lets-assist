"use client";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { removeMember, updateMemberRole } from "./actions";
import { MEMBER_ROLE_LABELS, type OrganizationMember } from "./members-shared";

export type RemovingMember = { id: string; name: string };
export type PendingRoleChange = RemovingMember & {
  role: OrganizationMember["role"];
};

export function useMemberActions({
  organizationId,
  currentUserId,
}: {
  organizationId: string;
  currentUserId: string | undefined;
}) {
  const [processingMember, setProcessingMember] = useState<string | null>(null);
  const [removingMember, setRemovingMember] = useState<RemovingMember | null>(
    null,
  );
  const [pendingRole, setPendingRole] = useState<PendingRoleChange | null>(
    null,
  );
  const inFlight = useRef(false);

  function handleUpdateRole(
    memberId: string,
    userId: string,
    userName: string,
    newRole: OrganizationMember["role"],
  ) {
    if (inFlight.current) return;
    if (!currentUserId || userId === currentUserId) {
      toast.error("Ask another admin to change your role.");
      return;
    }
    setPendingRole({ id: memberId, name: userName, role: newRole });
  }

  async function confirm(change: RemovingMember | PendingRoleChange | null) {
    if (!change || inFlight.current) return;
    inFlight.current = true;
    setProcessingMember(change.id);
    try {
      const memberId = change.id;
      const newRole = "role" in change ? change.role : null;
      const result = newRole
        ? await updateMemberRole(organizationId, memberId, newRole)
        : await removeMember(organizationId, memberId);
      if (!("success" in result) || !result.success) {
        toast.error(result.error || "Couldn’t confirm this membership change.");
        return;
      }
      toast.success(
        newRole
          ? change.name +
              "’s role changed to " +
              MEMBER_ROLE_LABELS[newRole] +
              "."
          : change.name + " was removed from the organization.",
      );
      // The action refreshes the list for both the ID and username route.
      // Preserve search, sort and filters instead of reloading the document.
      setRemovingMember(null);
      setPendingRole(null);
    } catch {
      toast.error(
        "Couldn’t confirm the change. Refresh the member list before trying again.",
      );
    } finally {
      inFlight.current = false;
      setProcessingMember(null);
    }
  }

  return {
    processingMember,
    removingMember,
    setRemovingMember,
    pendingRole,
    handleUpdateRole,
    cancelRoleChange: () => setPendingRole(null),
    handleRoleConfirm: () => confirm(pendingRole),
    handleRemoveConfirm: () => confirm(removingMember),
  };
}
