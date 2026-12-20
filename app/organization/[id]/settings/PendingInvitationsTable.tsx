"use client";

import { Loader2, MoreHorizontal, Send, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  isInvitationDeliveryUnconfirmed,
  type InvitationDuration,
} from "@/lib/organization/invitation-utils";
import type { InvitationHistoryRow } from "@/types/invitation";

export function getEffectiveInvitationStatus(invitation: InvitationHistoryRow) {
  return invitation.status === "pending" &&
    Date.parse(invitation.expires_at) <= Date.now()
    ? "expired"
    : invitation.status;
}

const date = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function InvitationStatus({
  invitation,
}: {
  invitation: InvitationHistoryRow;
}) {
  const status = getEffectiveInvitationStatus(invitation);
  const unknown = isInvitationDeliveryUnconfirmed(invitation);
  const delivery = invitation.email_delivery_status;
  const active = status === "pending" || status === "expired";
  return (
    <div className="grid gap-1 whitespace-normal">
      <div className="flex flex-wrap gap-1">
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
        {unknown ? (
          <Badge variant="warning">Email unconfirmed</Badge>
        ) : delivery === "sent" ? (
          <Badge variant="outline">Email sent</Badge>
        ) : delivery === "failed" ? (
          <Badge variant="destructive">Email failed</Badge>
        ) : delivery === "skipped" ? (
          <Badge variant="neutral">Email skipped</Badge>
        ) : (
          <Badge variant="neutral">Email not sent</Badge>
        )}
      </div>
      {active && (unknown || invitation.email_delivery_error) && (
        <p className="max-w-72 text-xs text-muted-foreground wrap-anywhere">
          {unknown
            ? "Check with the recipient before taking further action. Resending is paused to prevent duplicate emails."
            : invitation.email_delivery_error}
        </p>
      )}
    </div>
  );
}

function Timing({ invitation }: { invitation: InvitationHistoryRow }) {
  const status = getEffectiveInvitationStatus(invitation);
  const attempted =
    invitation.last_email_attempt_at || invitation.last_email_sent_at;
  return (
    <div className="grid gap-0.5 whitespace-normal text-xs text-muted-foreground">
      {attempted && (
        <span>
          {invitation.email_delivery_status === "sent"
            ? "Sent"
            : "Last attempt"}{" "}
          {date.format(new Date(attempted))}
        </span>
      )}
      {status === "pending" || status === "expired" ? (
        <span>
          {status === "expired" ? "Expired" : "Expires"}{" "}
          {date.format(new Date(invitation.expires_at))}
        </span>
      ) : null}
    </div>
  );
}

type PendingInvitationsTableProps = {
  invitations: InvitationHistoryRow[];
  selectedIds: string[];
  busy: boolean;
  busyInvitationId: string | null;
  onSelectedIdsChange: (ids: string[]) => void;
  onResend: (
    invitation: InvitationHistoryRow,
    duration: InvitationDuration,
  ) => void;
  onCancel: (ids: string[]) => void;
};

export default function PendingInvitationsTable({
  invitations,
  selectedIds,
  busy,
  busyInvitationId,
  onSelectedIdsChange,
  onResend,
  onCancel,
}: PendingInvitationsTableProps) {
  const pending = invitations
    // A link can expire before its stored status changes. It still occupies
    // the pending slot until it is explicitly cancelled or renewed.
    .filter((invitation) => invitation.status === "pending")
    .map((invitation) => invitation.id);
  return (
    <div className="min-w-0 overflow-hidden rounded-md border">
      <Table className="table-fixed">
        <TableHeader>
          <TableRow>
            {pending.length > 0 && (
              <TableHead className="w-9">
                <Checkbox
                  disabled={busy}
                  checked={pending.every((id) => selectedIds.includes(id))}
                  indeterminate={
                    selectedIds.length > 0 &&
                    selectedIds.length < pending.length
                  }
                  onCheckedChange={(checked) =>
                    onSelectedIdsChange(checked ? pending : [])
                  }
                  aria-label="Select all pending invitations on this page"
                />
              </TableHead>
            )}
            <TableHead>Recipient</TableHead>
            <TableHead className="hidden md:table-cell">
              Invitation and email
            </TableHead>
            <TableHead className="hidden lg:table-cell">Activity</TableHead>
            <TableHead className="w-12">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {invitations.map((invitation) => {
            const status = getEffectiveInvitationStatus(invitation);
            const canCancel = invitation.status === "pending";
            const canResend =
              (canCancel || status === "expired") &&
              !isInvitationDeliveryUnconfirmed(invitation);
            return (
              <TableRow key={invitation.id}>
                {pending.length > 0 && (
                  <TableCell>
                    {canCancel && (
                      <Checkbox
                        checked={selectedIds.includes(invitation.id)}
                        disabled={busy}
                        onCheckedChange={(checked) =>
                          onSelectedIdsChange(
                            checked
                              ? [...new Set([...selectedIds, invitation.id])]
                              : selectedIds.filter(
                                  (id) => id !== invitation.id,
                                ),
                          )
                        }
                        aria-label={`Select ${invitation.email}`}
                      />
                    )}
                  </TableCell>
                )}
                <TableCell className="whitespace-normal">
                  <div className="grid min-w-0 gap-1 wrap-anywhere">
                    <span className="font-medium">{invitation.email}</span>
                    <span className="text-xs text-muted-foreground">
                      {invitation.invited_full_name &&
                        `${invitation.invited_full_name} · `}
                      {invitation.role === "staff" ? "Staff" : "Member"}
                    </span>
                    <div className="md:hidden">
                      <InvitationStatus invitation={invitation} />
                    </div>
                    <div className="lg:hidden">
                      <Timing invitation={invitation} />
                    </div>
                  </div>
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  <InvitationStatus invitation={invitation} />
                </TableCell>
                <TableCell className="hidden lg:table-cell">
                  <Timing invitation={invitation} />
                </TableCell>
                <TableCell>
                  {(canCancel || canResend) && (
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon"
                            disabled={busy}
                            aria-label={`Actions for ${invitation.email}`}
                          >
                            {busyInvitationId === invitation.id ? (
                              <Loader2 className="animate-spin" />
                            ) : (
                              <MoreHorizontal />
                            )}
                          </Button>
                        }
                      />
                      <DropdownMenuContent align="end">
                        {canResend && (
                          <>
                            <DropdownMenuItem
                              onClick={() => onResend(invitation, "1_week")}
                            >
                              <Send />
                              Resend (1 week)
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => onResend(invitation, "1_month")}
                            >
                              <Send />
                              Resend (1 month)
                            </DropdownMenuItem>
                          </>
                        )}
                        {canCancel && canResend && <DropdownMenuSeparator />}
                        {canCancel && (
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => onCancel([invitation.id])}
                          >
                            <XCircle />
                            Cancel invitation
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
