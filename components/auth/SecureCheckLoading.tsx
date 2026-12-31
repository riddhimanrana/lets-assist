"use client";

import { Loader2, ShieldAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { authCheckCopy } from "@/lib/i18n/auth-check";
import type { Locale } from "@/lib/i18n/locale";
import { cn } from "@/lib/utils";

export function SecureCheckLoading({ locale = "en" }: { locale?: Locale }) {
  const copy = authCheckCopy[locale];
  return (
    <div className="bg-background absolute inset-0 z-10 flex items-center justify-center gap-3 rounded-lg">
      <Loader2
        aria-hidden="true"
        className="text-muted-foreground size-4 shrink-0 animate-spin motion-reduce:animate-none"
      />
      <span className="grid gap-0.5">
        <span className="text-sm font-medium">{copy.preparing}</span>
        <span className="text-muted-foreground text-xs">
          {copy.almostReady}
        </span>
      </span>
    </div>
  );
}

interface SecureCheckUnavailableProps {
  locale?: Locale;
  onRetry: () => void;
  className?: string;
}

/**
 * Shown when the Turnstile widget never initialized, so people know what
 * happened and can start another attempt instead of waiting indefinitely.
 */
export function SecureCheckUnavailable({
  locale = "en",
  onRetry,
  className,
}: SecureCheckUnavailableProps) {
  const copy = authCheckCopy[locale];
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="secure-check-unavailable"
      className={cn(
        "flex w-full min-w-0 [overflow-wrap:anywhere] items-start gap-3 rounded-lg border p-3 text-left",
        className,
      )}
    >
      <ShieldAlert
        aria-hidden="true"
        className="text-muted-foreground mt-0.5 size-4 shrink-0"
      />
      <div className="grid gap-1">
        <span className="text-sm font-medium">{copy.title}</span>
        <span className="text-muted-foreground text-sm">
          {copy.description}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRetry}
          className="mt-1 w-fit"
        >
          {copy.retryLabel}
        </Button>
      </div>
    </div>
  );
}
