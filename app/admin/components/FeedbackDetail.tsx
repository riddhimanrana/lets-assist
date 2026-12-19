"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Flag,
  Loader2,
} from "lucide-react";
import { format } from "date-fns";
import { tz } from "@date-fns/tz";

import { NoAvatar } from "@/components/shared/NoAvatar";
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
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Kbd } from "@/components/ui/kbd";

import { statusTone } from "./admin-status";
import {
  getValidDate,
  statusLabel,
  type FeedbackItem,
  type ModerationStatus,
} from "./FeedbackTabModel";

export function FeedbackDetail({
  selectedFeedback,
  selectByOffset,
  canNext,
  canPrevious,
  handleModeration,
  handleDelete,
  isActionLoading,
}: {
  selectedFeedback: FeedbackItem | null;
  selectByOffset: (offset: number) => void;
  canPrevious: boolean;
  canNext: boolean;
  handleModeration: (status: ModerationStatus) => Promise<void>;
  handleDelete: (id: string) => Promise<void>;
  isActionLoading: boolean;
}) {
  const [removeOpen, setRemoveOpen] = useState(false);

  if (!selectedFeedback) {
    return (
      <Card className="h-fit min-w-0 xl:sticky xl:top-4">
        <CardHeader>
          <CardTitle>
            <h2
              id="feedback-detail-heading"
              tabIndex={-1}
              className="scroll-mt-20 rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
            >
              Feedback details
            </h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground text-sm">
            Select a feedback item to review.
          </p>
        </CardContent>
      </Card>
    );
  }

  const selectedDate = getValidDate(selectedFeedback.created_at);
  const selectedModerationDate = getValidDate(
    selectedFeedback.moderation_reviewed_at,
  );
  const selectedStatus = selectedFeedback.moderation_status ?? "pending";
  const submitterName =
    selectedFeedback.profiles?.full_name ||
    selectedFeedback.profiles?.username ||
    selectedFeedback.email ||
    "Guest";

  return (
    <Card className="h-fit min-w-0 xl:sticky xl:top-4">
      <CardHeader>
        <CardTitle>
          <h2
            id="feedback-detail-heading"
            tabIndex={-1}
            className="scroll-mt-20 rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
          >
            Feedback details
          </h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid min-w-0 grid-cols-1 gap-5">
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" className="capitalize">
                {selectedFeedback.section}
              </Badge>
              <Badge variant={statusTone(selectedStatus)}>
                {statusLabel[selectedStatus]}
              </Badge>
            </div>
            <span className="text-muted-foreground text-xs">
              {selectedDate
                ? format(selectedDate, "PPP p", { in: tz("UTC") })
                : "Unknown date"}
            </span>
          </div>

          <h3 className="text-lg leading-tight font-semibold wrap-anywhere">
            {selectedFeedback.title}
            {selectedFeedback.rating ? ` · ${selectedFeedback.rating}/5` : ""}
          </h3>
          <p className="max-h-80 min-w-0 overflow-y-auto text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
            {selectedFeedback.feedback || "Rating only"}
          </p>
          {selectedFeedback.truncated && (
            <p className="text-destructive text-sm">
              Only part of this submission is visible. Approval is unavailable.
            </p>
          )}
        </div>

        <dl className="divide-y border-y text-sm">
          <div className="flex items-center justify-between gap-3 py-2.5">
            <dt className="text-muted-foreground">Submitted by</dt>
            <dd className="flex min-w-0 items-center gap-2">
              <Avatar className="size-6">
                <AvatarFallback>
                  <NoAvatar fullName={submitterName} />
                </AvatarFallback>
              </Avatar>
              <span className="min-w-0 truncate font-medium">
                {submitterName}
              </span>
            </dd>
          </div>
          {selectedFeedback.profiles?.username && (
            <div className="flex min-w-0 items-start justify-between gap-3 py-2.5">
              <dt className="text-muted-foreground">Account</dt>
              <dd className="min-w-0 text-right wrap-anywhere">
                <Link
                  href={`/profile/${encodeURIComponent(selectedFeedback.profiles.username)}`}
                  prefetch={false}
                  className="font-medium underline underline-offset-4"
                >
                  @{selectedFeedback.profiles.username}
                </Link>
              </dd>
            </div>
          )}
          {selectedFeedback.email && (
            <div className="flex min-w-0 items-start justify-between gap-3 py-2.5">
              <dt className="text-muted-foreground shrink-0">
                Submitted email
              </dt>
              <dd className="min-w-0 text-right wrap-anywhere">
                {selectedFeedback.email}
              </dd>
            </div>
          )}
          {selectedModerationDate ? (
            <div className="flex items-start justify-between gap-3 py-2.5">
              <dt className="text-muted-foreground">Last reviewed</dt>
              <dd>
                {format(selectedModerationDate, "PPP p", { in: tz("UTC") })}
              </dd>
            </div>
          ) : null}
        </dl>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            onClick={() => void handleModeration("approved")}
            disabled={isActionLoading || selectedFeedback.truncated}
          >
            {isActionLoading ? (
              <Loader2 data-icon="inline-start" className="animate-spin" />
            ) : (
              <Check data-icon="inline-start" />
            )}
            Approve + next
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void handleModeration("flagged")}
            disabled={isActionLoading}
          >
            <Flag data-icon="inline-start" />
            Flag + next
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void handleModeration("archived")}
            disabled={isActionLoading}
          >
            <Archive data-icon="inline-start" />
            Archive + next
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            onClick={() => selectByOffset(-1)}
            disabled={isActionLoading || !canPrevious}
          >
            <ChevronLeft data-icon="inline-start" />
            Previous
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => selectByOffset(1)}
            disabled={isActionLoading || !canNext}
          >
            Next
            <ChevronRight data-icon="inline-end" />
          </Button>
          {selectedStatus !== "pending" && (
            <Button
              variant="ghost"
              disabled={isActionLoading}
              onClick={() => void handleModeration("pending")}
            >
              Reopen
            </Button>
          )}
          <Button
            type="button"
            variant="destructive-ghost"
            className="ml-auto"
            onClick={() => setRemoveOpen(true)}
            disabled={isActionLoading}
          >
            Remove
          </Button>
        </div>
      </CardContent>
      <CardFooter className="text-muted-foreground flex-wrap gap-x-4 gap-y-2 text-xs">
        <span className="basis-full">
          Shortcuts work when a submission or the details heading has focus.
        </span>
        <span className="flex items-center gap-1">
          Next <Kbd>J</Kbd> <Kbd>N</Kbd> <Kbd>↓</Kbd>
        </span>
        <span className="flex items-center gap-1">
          Previous <Kbd>K</Kbd> <Kbd>P</Kbd> <Kbd>↑</Kbd>
        </span>
        <span className="flex items-center gap-1">
          Approve <Kbd>A</Kbd>
        </span>
        <span className="flex items-center gap-1">
          Flag <Kbd>F</Kbd>
        </span>
        <span className="flex items-center gap-1">
          Archive <Kbd>R</Kbd>
        </span>
      </CardFooter>

      <AlertDialog open={removeOpen} onOpenChange={setRemoveOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this feedback?</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              “{selectedFeedback.title}” will be permanently deleted. This can’t
              be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setRemoveOpen(false);
                void handleDelete(selectedFeedback.id);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
