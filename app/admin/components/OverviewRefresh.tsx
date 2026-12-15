"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

export function OverviewRefresh({
  version,
  readAt,
}: {
  version: string;
  readAt: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [requested, setRequested] = useState<string | null>(null);
  // A completed transition by itself does not prove new data arrived.
  const unchanged = requested === version;
  const label = pending
    ? "Refreshing queues…"
    : unchanged
      ? "Refresh unconfirmed. Try again."
      : readAt
        ? null
        : "Queue data unavailable.";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-disabled={pending}
        aria-busy={pending}
        onClick={() => {
          if (pending) return;
          setRequested(version);
          startTransition(() => router.refresh());
        }}
      >
        {pending ? (
          <Spinner aria-hidden="true" />
        ) : (
          <RefreshCw aria-hidden="true" />
        )}
        Refresh overview
      </Button>
      <span
        role="status"
        aria-live="polite"
        className="text-muted-foreground text-xs tabular-nums"
      >
        {label ??
          (readAt && (
            <time dateTime={readAt}>
              Queues loaded at {readAt.slice(11, 19)} UTC
            </time>
          ))}
      </span>
    </div>
  );
}
