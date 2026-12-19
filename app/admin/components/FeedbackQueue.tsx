"use client";

import { ChevronLeft, ChevronRight, MessageSquare } from "lucide-react";
import { format, formatDistanceToNowStrict } from "date-fns";
import { tz } from "@date-fns/tz";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { cn } from "@/lib/utils";
import { useHydrated } from "@/hooks/useHydrated";

import { statusTone } from "./admin-status";
import {
  getValidDate,
  statusLabel,
  type FeedbackItem,
} from "./FeedbackTabModel";

export function FeedbackQueue({
  filteredFeedback,
  selectedId,
  setSelectedId,
  selectedIndex,
  selectByOffset,
  canNext,
  canPrevious,
  disabled,
}: {
  filteredFeedback: FeedbackItem[];
  selectedId: string | null;
  setSelectedId: (value: string | null) => void;
  selectedIndex: number;
  selectByOffset: (offset: number) => void;
  canNext: boolean;
  canPrevious: boolean;
  disabled: boolean;
}) {
  const hydrated = useHydrated();
  const resultsSummary =
    filteredFeedback.length === 1
      ? "1 on this page"
      : `${filteredFeedback.length.toLocaleString()} on this page`;

  const queuePosition =
    selectedIndex >= 0
      ? `${selectedIndex + 1} / ${Math.max(filteredFeedback.length, 1)}`
      : "0 / 0";

  return (
    <Card className="min-w-0 gap-0 pb-0">
      <CardHeader className="border-b">
        <CardTitle>Review queue</CardTitle>
        <CardDescription>{resultsSummary}</CardDescription>
        <CardAction className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => selectByOffset(-1)}
            disabled={disabled || !canPrevious}
          >
            <ChevronLeft />
            <span className="sr-only">Previous feedback</span>
          </Button>
          <span className="text-muted-foreground min-w-14 text-center text-xs tabular-nums">
            {queuePosition}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => selectByOffset(1)}
            disabled={disabled || !canNext}
          >
            <ChevronRight />
            <span className="sr-only">Next feedback</span>
          </Button>
        </CardAction>
      </CardHeader>

      {filteredFeedback.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia>
              <MessageSquare
                className="text-muted-foreground size-5"
                aria-hidden="true"
              />
            </EmptyMedia>
            <EmptyTitle className="text-base">Nothing to review</EmptyTitle>
            <EmptyDescription>
              No feedback matches the current filters.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul
          aria-label="Feedback submissions"
          className="max-h-[42vh] min-w-0 divide-y overflow-y-auto xl:max-h-[68vh]"
        >
          {filteredFeedback.map((item) => {
            const isSelected = item.id === selectedId;
            const moderation = item.moderation_status ?? "pending";
            const createdAt = getValidDate(item.created_at);

            return (
              <li key={item.id}>
                <button
                  type="button"
                  data-feedback-row=""
                  disabled={disabled}
                  aria-controls="feedback-detail-heading"
                  onClick={() => setSelectedId(item.id)}
                  aria-current={isSelected ? "true" : undefined}
                  className={cn(
                    "focus-visible:ring-ring/50 grid w-full min-w-0 grid-cols-1 gap-1 px-4 py-3 text-left transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-inset",
                    isSelected ? "bg-muted" : "hover:bg-muted/50",
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="line-clamp-1 min-w-0 text-sm font-medium wrap-anywhere">
                      {item.title}
                      {item.rating ? ` · ${item.rating}/5` : ""}
                    </p>
                    <span className="text-muted-foreground shrink-0 text-xs">
                      {createdAt
                        ? hydrated
                          ? formatDistanceToNowStrict(createdAt, {
                              addSuffix: true,
                            })
                          : format(createdAt, "MMM d, yyyy", {
                              in: tz("UTC"),
                            })
                        : "Unknown date"}
                    </span>
                  </div>

                  <p className="text-muted-foreground line-clamp-2 min-w-0 text-sm wrap-anywhere">
                    {item.feedback}
                  </p>

                  <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <Badge variant="outline" className="capitalize">
                      {item.section}
                    </Badge>
                    <Badge variant={statusTone(moderation)}>
                      {statusLabel[moderation]}
                    </Badge>
                    <span className="max-w-full min-w-0 truncate">
                      {item.profiles?.full_name ||
                        item.profiles?.username ||
                        item.email}
                    </span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
