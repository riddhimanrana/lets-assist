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
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  cancelInvitations,
  getOrganizationInvitations,
  resendInvitation,
} from "@/app/organization/[id]/admin/actions";
import type { OrganizationInvitationsPage } from "@/types/invitation";
import {
  getInvitationDurationLabel,
  type InvitationDuration,
} from "@/lib/organization/invitation-utils";
import PendingInvitationsTable from "./PendingInvitationsTable";

type StatusFilter = Parameters<typeof getOrganizationInvitations>[1] & string;
const statuses = [
  { value: "pending", label: "Pending" },
  { value: "accepted", label: "Accepted" },
  { value: "expired", label: "Expired" },
  { value: "cancelled", label: "Cancelled" },
  { value: "all", label: "All statuses" },
] as const;
const PAGE_SIZE = 10;
type Change =
  | { type: "cancel"; ids: string[] }
  | { type: "resend"; id: string; duration: InvitationDuration };
type Notice = { success: boolean; message: string };

export default function PendingInvitations({
  organizationId,
  refreshKey = 0,
}: {
  organizationId: string;
  refreshKey?: number;
}) {
  const [filter, setFilter] = useState<StatusFilter>("pending");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<OrganizationInvitationsPage | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState<Change | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    async function read() {
      setItems(null);
      setReadError(null);
      setSelected([]);
      setReview(null);
      try {
        const term = search.trim();
        const result = term
          ? await getOrganizationInvitations(
              organizationId,
              filter,
              page,
              PAGE_SIZE,
              term,
            )
          : await getOrganizationInvitations(
              organizationId,
              filter,
              page,
              PAGE_SIZE,
            );
        if (!current) return;
        if (result.error) {
          setReadError(result.error);
        } else if (page > result.totalPages) {
          setPage(result.totalPages);
        } else {
          setItems(result);
        }
      } catch {
        if (current)
          setReadError("Couldn’t load invitations. Please try again.");
      }
    }
    const timer = setTimeout(() => void read(), search.trim() ? 250 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [organizationId, refreshKey, filter, search, page, reload]);

  function reset(nextPage = 1) {
    setPage(nextPage);
    setItems(null);
    setReadError(null);
    setReview(null);
    setSelected([]);
    setNotice(null);
  }

  async function confirm(change: Change) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setReview(null);
    setNotice(null);
    try {
      if (change.type === "cancel") {
        const cancelled = await cancelInvitations({
          organizationId,
          invitationIds: change.ids,
        });
        setNotice({
          success: cancelled.success,
          message:
            cancelled.error ||
            (cancelled.cancelled === 1
              ? "Invitation cancelled."
              : `${cancelled.cancelled} invitations cancelled.`),
        });
      } else {
        const sent = await resendInvitation(change.id, change.duration);
        setNotice({
          success: sent.success,
          message: sent.success
            ? "The email provider accepted the invitation for sending."
            : sent.error || "Check delivery before resending.",
        });
      }
    } catch {
      setNotice({
        success: false,
        message:
          "Couldn’t confirm this change. Refresh invitation history before retrying.",
      });
    } finally {
      setSelected([]);
      setItems(null);
      setReload((n) => n + 1);
      setBusy(false);
      writing.current = false;
    }
  }

  const loading = !items && !readError;
  const subject = items?.invitations.find(
    (item) =>
      item.id === (review?.type === "resend" ? review.id : review?.ids[0]),
  )?.email;
  const name = statuses
    .find((item) => item.value === filter)
    ?.label.toLowerCase();
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Search invitations by email"
          placeholder="Search by email"
          className="min-w-0 basis-48 grow"
          maxLength={254}
          value={search}
          disabled={busy}
          onChange={(event) => {
            reset();
            setSearch(event.target.value);
          }}
        />
        <Select
          items={statuses}
          value={filter}
          disabled={busy}
          onValueChange={(value) => {
            if (value && value !== filter) {
              reset();
              setFilter(value as StatusFilter);
            }
          }}
        >
          <SelectTrigger className="w-36" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {statuses.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Refresh invitations"
          disabled={loading || busy}
          onClick={() => {
            reset(page);
            setReload((n) => n + 1);
          }}
        >
          <RefreshCw
            className={loading ? "motion-safe:animate-spin" : undefined}
          />
        </Button>
      </div>

      {selected.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-muted-foreground text-sm">
            {selected.length} selected
          </span>
          <Button
            variant="destructive-ghost"
            disabled={busy}
            onClick={() => setReview({ type: "cancel", ids: selected })}
          >
            <XCircle />
            Cancel selected
          </Button>
        </div>
      )}

      {notice && (
        <Alert
          variant={notice.success ? "success" : "destructive"}
          role={notice.success ? "status" : "alert"}
        >
          {notice.success ? <CheckCircle2 /> : <AlertCircle />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      {readError ? (
        <Alert variant="destructive" role="alert">
          <AlertCircle />
          <AlertDescription>
            {readError}
            <Button
              size="sm"
              variant="outline"
              onClick={() => setReload((n) => n + 1)}
            >
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : !items ? (
        <div className="grid gap-2" aria-busy="true" aria-live="polite">
          <span className="sr-only">Loading invitations</span>
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : !items.invitations.length ? (
        <Empty className="border p-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Mail />
            </EmptyMedia>
            <EmptyTitle>
              {search.trim()
                ? "No matching invitations"
                : filter === "all"
                  ? "No invitations yet"
                  : `No ${name} invitations`}
            </EmptyTitle>
            <EmptyDescription>
              {filter === "all" && !search.trim()
                ? "Invitations will appear here after you invite people."
                : "Try a different address or view all invitation statuses."}
            </EmptyDescription>
          </EmptyHeader>
          {(search.trim() || filter !== "all") && (
            <Button
              variant="outline"
              onClick={() => {
                reset();
                setSearch("");
                setFilter("all");
              }}
            >
              Show all invitations
            </Button>
          )}
        </Empty>
      ) : (
        <>
          <PendingInvitationsTable
            invitations={items.invitations}
            selectedIds={selected}
            busy={busy}
            onSelectedIdsChange={setSelected}
            onCancel={(id) => setReview({ type: "cancel", ids: [id] })}
            onResend={(id, duration) =>
              setReview({ type: "resend", id, duration })
            }
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="text-muted-foreground" aria-live="polite">
              {(items.page - 1) * PAGE_SIZE + 1}–
              {Math.min(items.page * PAGE_SIZE, items.total)} of {items.total}
            </span>
            {items.totalPages > 1 && (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1 || busy}
                  onClick={() => reset(page - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= items.totalPages || busy}
                  onClick={() => reset(page + 1)}
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        </>
      )}

      <AlertDialog
        open={!!review}
        onOpenChange={(open) => {
          if (!open) setReview(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {review?.type === "resend"
                ? "Resend invitation?"
                : review?.ids.length === 1
                  ? "Cancel this invitation?"
                  : `Cancel ${review?.ids.length ?? 0} invitations?`}
            </AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              {review?.type === "resend"
                ? `Email ${subject} a new link valid for ${getInvitationDurationLabel(review.duration)}. The old link stops working immediately, even if delivery fails.`
                : `This will deactivate ${review?.ids.length === 1 ? `the link for ${subject}` : "the selected links"}. The invitations will stay in your history.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <AlertDialogAction
              variant={review?.type === "resend" ? "default" : "destructive"}
              onClick={() => {
                if (review) void confirm(review);
              }}
            >
              {review?.type === "resend"
                ? "Resend invitation"
                : review?.ids.length === 1
                  ? "Cancel invitation"
                  : "Cancel invitations"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
