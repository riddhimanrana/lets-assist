"use client";

import { MoreHorizontal, Send, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  isInvitationDeliveryUnconfirmed,
  type InvitationDuration,
} from "@/lib/organization/invitation-utils";
import type { InvitationListItem } from "@/types/invitation";

export function getEffectiveInvitationStatus(invitation: InvitationListItem) {
  if (
    invitation.status === "pending" &&
    Date.parse(invitation.expires_at) <= Date.now()
  )
    return "expired";
  return invitation.status;
}

const date = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});
function displayDate(value: string) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? date.format(time) : "Date unavailable";
}

function delivery(invitation: InvitationListItem) {
  if (isInvitationDeliveryUnconfirmed(invitation))
    return "Email unconfirmed. Check delivery before resending.";
  switch (invitation.email_delivery_status) {
    case "sent":
      return "Accepted for sending";
    case "failed":
      return "Email failed";
    case "skipped":
      return "Email skipped";
    default:
      return "No confirmed email";
  }
}

export default function PendingInvitationsTable({
  invitations,
  selectedIds,
  busy,
  onSelectedIdsChange,
  onResend,
  onCancel,
}: {
  invitations: InvitationListItem[];
  selectedIds: string[];
  busy: boolean;
  onSelectedIdsChange: (ids: string[]) => void;
  onResend: (id: string, duration: InvitationDuration) => void;
  onCancel: (id: string) => void;
}) {
  const pending = invitations.filter((item) => item.status === "pending");
  const allSelected =
    pending.length > 0 &&
    pending.every((item) => selectedIds.includes(item.id));
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border">
      {pending.length > 0 && (
        <label className="bg-muted/40 flex cursor-pointer items-center gap-3 border-b px-3 py-2 text-sm font-medium">
          <Checkbox
            disabled={busy}
            checked={allSelected}
            indeterminate={!allSelected && selectedIds.length > 0}
            onCheckedChange={(checked) =>
              onSelectedIdsChange(checked ? pending.map((item) => item.id) : [])
            }
          />
          Select open invitations on this page
        </label>
      )}
      <ul aria-label="Invitations" className="divide-y">
        {invitations.map((invitation) => {
          const { id, email } = invitation;
          const status = getEffectiveInvitationStatus(invitation);
          const canCancel = invitation.status === "pending";
          const canResend =
            (status === "pending" || status === "expired") &&
            !isInvitationDeliveryUnconfirmed(invitation);
          const activity =
            invitation.last_email_attempt_at ?? invitation.last_email_sent_at;
          return (
            <li key={id} className="flex items-start gap-3 px-3 py-3">
              {canCancel && (
                <Checkbox
                  className="mt-1"
                  aria-label={`Select ${email}`}
                  disabled={busy}
                  checked={selectedIds.includes(id)}
                  onCheckedChange={(checked) =>
                    onSelectedIdsChange(
                      checked
                        ? [...new Set([...selectedIds, id])]
                        : selectedIds.filter((key) => key !== id),
                    )
                  }
                />
              )}
              <div className="grid min-w-0 flex-1 gap-1 text-sm">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 font-medium wrap-anywhere">
                    {email}
                  </span>
                  <Badge
                    className="capitalize"
                    variant={
                      status === "accepted"
                        ? "success"
                        : status === "expired"
                          ? "warning"
                          : status === "cancelled"
                            ? "neutral"
                            : "secondary"
                    }
                  >
                    {status}
                  </Badge>
                </div>
                <div className="text-muted-foreground flex flex-wrap gap-x-1 text-xs wrap-anywhere">
                  {invitation.invited_full_name && (
                    <span>{invitation.invited_full_name} ·</span>
                  )}
                  <span className="capitalize">{invitation.role}</span> ·{" "}
                  {status === "pending"
                    ? "Expires"
                    : status === "expired"
                      ? "Expired"
                      : "Created"}{" "}
                  {displayDate(
                    status === "pending" || status === "expired"
                      ? invitation.expires_at
                      : invitation.created_at,
                  )}
                </div>
                <div className="text-muted-foreground text-xs">
                  {delivery(invitation)}
                  {activity && <> · {displayDate(activity)}</>}
                </div>
              </div>
              {(canCancel || canResend) && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={busy}
                        aria-label={`Actions for ${email}`}
                      >
                        <MoreHorizontal />
                      </Button>
                    }
                  />
                  <DropdownMenuContent align="end">
                    {canResend && (
                      <>
                        <DropdownMenuItem
                          onClick={() => onResend(id, "1_week")}
                        >
                          <Send />
                          Resend for 1 week
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => onResend(id, "1_month")}
                        >
                          <Send />
                          Resend for 1 month
                        </DropdownMenuItem>
                      </>
                    )}
                    {canCancel && (
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => onCancel(id)}
                      >
                        <XCircle />
                        Cancel invitation
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
