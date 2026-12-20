"use client";

import { Clock, Loader2, MoreHorizontal, UserRoundX } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import {
  MEMBER_ROLE_LABELS,
  assignableMemberRoles,
  getMemberName,
  type OrganizationMember,
} from "./members-shared";

type MemberRole = OrganizationMember["role"];

export { assignableMemberRoles } from "./members-shared";

export function MemberRowMenu({
  member,
  viewerRole,
  currentUserId,
  processing,
  inactive,
  onViewHours,
  onUpdateRole,
  onRemove,
}: {
  member: OrganizationMember;
  viewerRole: string | null;
  currentUserId: string | undefined;
  processing: boolean;
  inactive: boolean;
  onViewHours: (member: OrganizationMember) => void;
  onUpdateRole: (
    memberId: string,
    userId: string,
    userName: string,
    newRole: MemberRole,
  ) => void;
  onRemove: (member: { id: string; name: string }) => void;
}) {
  const name = getMemberName(member);

  const roles = assignableMemberRoles({ viewerRole, currentUserId, member });
  const canManage = roles.length > 0;

  return (
    <div className="flex justify-end">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Actions for ${name}`}
              disabled={processing}
            >
              {processing ? (
                <Loader2 className="animate-spin" />
              ) : (
                <MoreHorizontal />
              )}
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onClick={() => onViewHours(member)}>
            <Clock />
            View hours
          </DropdownMenuItem>

          {canManage && (
            <>
              <DropdownMenuSeparator />
              {!inactive && (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Role</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={member.role}
                    onValueChange={(value) => {
                      const newRole = value as MemberRole;
                      if (newRole === member.role) return;
                      onUpdateRole(member.id, member.user_id, name, newRole);
                    }}
                  >
                    {roles.map((role) => (
                      <DropdownMenuRadioItem key={role} value={role}>
                        {MEMBER_ROLE_LABELS[role]}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
              )}
              {!inactive && <DropdownMenuSeparator />}
              <DropdownMenuItem
                variant="destructive"
                onClick={() => onRemove({ id: member.id, name })}
              >
                <UserRoundX />
                Remove from organization
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
