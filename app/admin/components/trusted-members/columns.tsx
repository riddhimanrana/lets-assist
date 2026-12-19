"use client";

import { ColumnDef } from "@/lib/table/legacy";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Check, X } from "lucide-react";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { NoAvatar } from "@/components/shared/NoAvatar";
import { ProfileHoverCard } from "@/components/shared/ProfileHoverCard";
import { format } from "date-fns";
import { tz } from "@date-fns/tz";
import { updateTrustedMemberStatus } from "../../actions";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { TrustedMemberReasonCell } from "./reason-cell";

import type { TrustedMember } from "@/lib/admin/trusted-applications";

export const columns: ColumnDef<TrustedMember>[] = [
  {
    header: "Account",
    enableHiding: false,
    accessorKey: "email", // Use email for sorting/filtering by default
    cell: ({ row }) => {
      const member = row.original;
      return (
        <ProfileHoverCard
          username={member.profiles?.username || "unknown"}
          fullName={member.profiles?.full_name || member.name}
          avatarUrl={member.profiles?.avatar_url || undefined}
        >
          <div className="flex min-w-0 max-w-72 cursor-pointer items-center gap-3 py-1">
            <Avatar className="size-8">
              <AvatarImage
                src={member.profiles?.avatar_url || undefined}
                alt={member.profiles?.full_name || member.name}
              />
              <AvatarFallback>
                <NoAvatar
                  fullName={
                    member.profiles?.full_name ||
                    member.name ||
                    member.email.split("@")[0]
                  }
                />
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <div className="truncate font-medium">
                {member.profiles?.full_name || member.name}
              </div>
              <div className="text-xs text-muted-foreground truncate">
                {member.profiles?.email || "Account email unavailable"}
              </div>
            </div>
          </div>
        </ProfileHoverCard>
      );
    },
  },
  {
    accessorKey: "reason",
    header: "Reason",
    cell: ({ row }) => {
      const member = row.original;
      return (
        <TrustedMemberReasonCell
          reason={member.reason}
          name={member.profiles?.full_name || member.name}
          email={member.profiles?.email || "Account email unavailable"}
        />
      );
    },
  },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => {
      const status = row.original.status;
      if (status === true) {
        return <Badge variant="success">Approved</Badge>;
      }
      if (status === false) {
        return <Badge variant="destructive">Denied</Badge>;
      }
      return <Badge variant="warning">Pending</Badge>;
    },
  },
  {
    accessorKey: "created_at",
    header: "Applied",
    cell: ({ row }) => {
      return (
        <span className="text-sm text-muted-foreground">
          {format(new Date(row.original.created_at), "MMM d, yyyy", {
            in: tz("UTC"),
          })}
        </span>
      );
    },
  },
  {
    id: "actions",
    enableHiding: false,
    header: () => <div className="text-right">Actions</div>,
    cell: ({ row }) => <ActionsCell member={row.original} />,
  },
];

function ActionsCell({ member }: { member: TrustedMember }) {
  const router = useRouter();
  const [decision, setDecision] = useState<boolean | null>(null);

  const locked = useRef(false);
  const [saving, setSaving] = useState(false);
  async function decide(status: boolean) {
    if (locked.current) return;
    locked.current = true;
    setDecision(null);
    setSaving(true);
    try {
      const result = await updateTrustedMemberStatus(
        member.user_id || member.id,
        status,
        member.status,
      );
      if (result.error) toast.error(result.error);
      else
        toast.success(
          status
            ? "Member approved"
            : member.status
              ? "Trusted access revoked"
              : "Application denied",
        );
      router.refresh();
    } catch {
      toast.error(
        "Could not confirm this decision. Refresh the application before trying again.",
      );
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }

  const name =
    member.profiles?.full_name ||
    member.name ||
    member.profiles?.email ||
    "this applicant";
  const isRevoke = member.status === true;
  const denyLabel = isRevoke ? "Revoke access" : "Deny";

  return (
    <div className="flex justify-end gap-1">
      {/* Pending and denied applications can be approved */}
      {member.status !== true && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon"
                variant="ghost"
                disabled={saving || !member.profiles}
                onClick={() => setDecision(true)}
                aria-label={`Approve ${name}`}
              />
            }
          >
            <Check aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent>Approve</TooltipContent>
        </Tooltip>
      )}

      {/* Pending applications can be denied; approved members can be revoked */}
      {member.status !== false && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon"
                variant="destructive-ghost"
                disabled={saving}
                onClick={() => setDecision(false)}
                aria-label={
                  isRevoke ? `Revoke access for ${name}` : `Deny ${name}`
                }
              />
            }
          >
            <X aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent>{denyLabel}</TooltipContent>
        </Tooltip>
      )}

      <AlertDialog
        open={decision !== null}
        onOpenChange={(open) => {
          if (!open) setDecision(null);
        }}
      >
        <AlertDialogContent className="max-h-[85svh] overflow-y-auto [overflow-wrap:anywhere]">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {decision
                ? "Approve " + name + "?"
                : isRevoke
                  ? `Revoke trusted access for ${name}?`
                  : `Deny ${name}'s application?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {decision
                ? "They’ll be able to create organizations and list projects publicly. Check the account and application details before approving."
                : isRevoke
                  ? "They lose trusted member status right away. You can approve them again later."
                  : "Their application is marked as denied. You can approve them later."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <dl className="grid min-w-0 gap-3 text-sm">
            <div>
              <dt className="text-muted-foreground">Account email</dt>
              <dd>{member.profiles?.email || "Unavailable"}</dd>
            </div>
            {member.name && member.name !== name && (
              <div>
                <dt className="text-muted-foreground">Name on application</dt>
                <dd>{member.name}</dd>
              </div>
            )}
            {member.email && member.email !== member.profiles?.email && (
              <div>
                <dt className="text-muted-foreground">
                  Contact email on application
                </dt>
                <dd>{member.email}</dd>
              </div>
            )}
            <div>
              <dt className="text-muted-foreground">Reason</dt>
              <dd className="whitespace-pre-wrap">
                {member.reason || "No reason provided"}
              </dd>
            </div>
          </dl>
          <AlertDialogFooter>
            <AlertDialogCancel variant="outline">Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant={decision ? "default" : "destructive"}
              disabled={saving || decision === null}
              onClick={() => {
                if (decision !== null) void decide(decision);
              }}
            >
              {decision ? "Approve application" : denyLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
