"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Mail,
  RefreshCw,
  XCircle,
} from "lucide-react";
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
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getOrganizationInvitations,
  resendInvitation,
} from "@/app/organization/[id]/admin/actions";
import { cancelInvitations } from "@/app/organization/[id]/admin/server/invitations";
import type {
  InvitationHistoryFilter,
  InvitationHistoryRow,
  OrganizationInvitationsPage,
} from "@/types/invitation";
import {
  getInvitationDurationLabel,
  type InvitationDuration,
} from "@/lib/organization/invitation-utils";
import PendingInvitationsTable from "./PendingInvitationsTable";

const STATUS_FILTER_OPTIONS = [
  { value: "pending", label: "Pending" },
  { value: "attention", label: "Needs attention" },
  { value: "accepted", label: "Accepted" },
  { value: "expired", label: "Expired" },
  { value: "cancelled", label: "Cancelled" },
  { value: "all", label: "All" },
] as const;
const PAGE_SIZE = 10;
type Action =
  | {
      type: "resend";
      invitation: InvitationHistoryRow;
      duration: InvitationDuration;
    }
  | { type: "cancel"; ids: string[] };
type Message = { success: boolean; text: string };
type Query = { filter: InvitationHistoryFilter; term: string; page: number };
const initial: Query = { filter: "pending", term: "", page: 1 };

export default function PendingInvitations({
  organizationId,
}: {
  organizationId: string;
}) {
  const [query, setQuery] = useState(initial);
  const [search, setSearch] = useState("");
  const [history, setHistory] = useState<OrganizationInvitationsPage | null>(
    null,
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState<Action | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const locked = useRef(false);
  const [message, setMessage] = useState<Message | null>(null);

  function changeQuery(next: Query) {
    setSelected([]);
    setHistory(null);
    setQuery(next);
  }

  useEffect(() => {
    if (search.trim() === query.term) return;
    const timer = window.setTimeout(
      () => changeQuery({ ...query, term: search.trim(), page: 1 }),
      300,
    );
    return () => window.clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    let stale = false;
    async function load() {
      try {
        const result = await getOrganizationInvitations(
          organizationId,
          query.filter,
          query.page,
          PAGE_SIZE,
          ...(query.term ? [query.term] : []),
        );
        if (stale) return;
        if (!result.error && query.page > result.totalPages) {
          changeQuery({ ...query, page: result.totalPages });
          return;
        }
        setHistory(result);
      } catch {
        if (!stale)
          setHistory({
            invitations: [],
            page: query.page,
            pageSize: PAGE_SIZE,
            totalPages: 1,
            total: 0,
            error: "Could not load invitation history. Refresh to try again.",
          });
      }
    }
    void load();
    return () => {
      stale = true;
    };
  }, [organizationId, query]);

  async function submit(action: Action) {
    if (locked.current) return;
    locked.current = true;
    setBusy(action);
    setConfirmation(null);
    setMessage(null);
    try {
      if (action.type === "resend") {
        const result = await resendInvitation(
          action.invitation.id,
          action.duration,
        );
        setMessage({
          success: result.success,
          text: result.success
            ? `Email accepted for sending to ${action.invitation.email}. The link expires in ${getInvitationDurationLabel(action.duration)}.`
            : result.error || "Could not resend the invitation.",
        });
      } else {
        const result = await cancelInvitations({
          organizationId,
          invitationIds: action.ids,
        });
        const count = result.cancelled ?? 0;
        setMessage({
          success: result.success,
          text: result.success
            ? count === action.ids.length
              ? `${count} invitation${count === 1 ? "" : "s"} cancelled.`
              : `${count} of ${action.ids.length} invitations cancelled. The others are no longer pending.`
            : result.error || "Could not cancel the invitations.",
        });
      }
    } catch {
      setMessage({
        success: false,
        text: "The request could not be confirmed. Check invitation history before trying again.",
      });
    } finally {
      locked.current = false;
      setBusy(null);
      changeQuery({ ...query });
    }
  }

  const cancelIds = confirmation?.type === "cancel" ? confirmation.ids : [];
  const singleCancel =
    cancelIds.length === 1
      ? history?.invitations.find((i) => i.id === cancelIds[0])
      : null;
  const filterLabel = STATUS_FILTER_OPTIONS.find(
    (option) => option.value === query.filter,
  )?.label;
  const isFiltered = Boolean(query.term) || query.filter !== "all";
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Search invitations by email"
          placeholder="Search by email"
          disabled={!!busy}
          value={search}
          maxLength={254}
          className="min-w-0 flex-[1_1_12rem]"
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          items={STATUS_FILTER_OPTIONS}
          disabled={!!busy}
          value={query.filter}
          onValueChange={(value) => {
            if (value) changeQuery({ ...query, filter: value, page: 1 });
          }}
        >
          <SelectTrigger className="w-44" aria-label="Filter by status">
            <SelectValue placeholder="Pending" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {STATUS_FILTER_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button
          variant="ghost"
          onClick={() => changeQuery({ ...query })}
          disabled={!history || !!busy}
        >
          <RefreshCw className={!history ? "animate-spin" : undefined} />
          Refresh
        </Button>
      </div>
      {query.filter === "attention" && (
        <p className="text-sm text-muted-foreground">
          These invitations have a failed, skipped, unconfirmed or missing email
          attempt. Check the status before resending.
        </p>
      )}
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">
            {selected.length} selected
          </span>
          <Button
            variant="destructive-ghost"
            onClick={() => setConfirmation({ type: "cancel", ids: selected })}
            disabled={!!busy}
          >
            <XCircle />
            Cancel selected
          </Button>
        </div>
      )}
      {message && (
        <Alert
          variant={message.success ? "success" : "destructive"}
          role={message.success ? "status" : "alert"}
        >
          {message.success ? <CheckCircle2 /> : <AlertCircle />}
          <AlertDescription className="wrap-anywhere">
            {message.text}
          </AlertDescription>
        </Alert>
      )}
      {!history ? (
        <div className="grid gap-2" aria-busy="true" aria-live="polite">
          <span className="sr-only">Loading invitations</span>
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : history.error ? (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertDescription>{history.error}</AlertDescription>
        </Alert>
      ) : history.invitations.length === 0 ? (
        <Empty className="border p-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Mail />
            </EmptyMedia>
            <EmptyTitle>
              {query.term
                ? "No matching invitations"
                : query.filter === "attention"
                  ? "No emails need attention"
                  : query.filter === "all"
                    ? "No invitations yet"
                    : `No ${filterLabel?.toLowerCase()} invitations`}
            </EmptyTitle>
            <EmptyDescription>
              {query.term
                ? "Check the email address or clear the filters."
                : "Invitations you create here appear in this history."}
            </EmptyDescription>
          </EmptyHeader>
          {isFiltered && (
            <Button
              variant="outline"
              onClick={() => {
                setSearch("");
                changeQuery({ ...initial, filter: "all" });
              }}
            >
              View all invitations
            </Button>
          )}
        </Empty>
      ) : (
        <>
          <PendingInvitationsTable
            invitations={history.invitations}
            selectedIds={selected}
            busy={!!busy}
            busyInvitationId={
              busy?.type === "resend"
                ? busy.invitation.id
                : (busy?.ids[0] ?? null)
            }
            onSelectedIdsChange={setSelected}
            onResend={(invitation, duration) =>
              setConfirmation({ type: "resend", invitation, duration })
            }
            onCancel={(ids) => setConfirmation({ type: "cancel", ids })}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground" role="status">
              {history.total} invitation{history.total === 1 ? "" : "s"}
            </p>
            {history.totalPages > 1 && (
              <nav
                aria-label="Invitation pages"
                className="flex flex-wrap items-center gap-2"
              >
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!!busy || query.page === 1}
                  onClick={() =>
                    changeQuery({ ...query, page: query.page - 1 })
                  }
                >
                  Previous
                </Button>
                <span className="text-sm">
                  Page {query.page} of {history.totalPages}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!!busy || query.page === history.totalPages}
                  onClick={() =>
                    changeQuery({ ...query, page: query.page + 1 })
                  }
                >
                  Next
                </Button>
              </nav>
            )}
          </div>
        </>
      )}
      <AlertDialog
        open={!!confirmation}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmation?.type === "resend"
                ? "Resend invitation?"
                : cancelIds.length === 1
                  ? "Cancel this invitation?"
                  : `Cancel ${cancelIds.length} invitations?`}
            </AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              {confirmation?.type === "resend"
                ? `Send a ${confirmation.invitation.role} invitation to ${confirmation.invitation.email}? The link will be valid for ${getInvitationDurationLabel(confirmation.duration)} from now.`
                : `${singleCancel ? `The link for ${singleCancel.email} will stop working.` : "The selected invitation links will stop working."} Your invitation history will be kept. Existing memberships will not change.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <AlertDialogAction
              variant={
                confirmation?.type === "resend" ? "default" : "destructive"
              }
              onClick={() => {
                if (confirmation) void submit(confirmation);
              }}
            >
              {confirmation?.type === "resend"
                ? "Resend email"
                : cancelIds.length === 1
                  ? "Cancel invitation"
                  : "Cancel invitations"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
