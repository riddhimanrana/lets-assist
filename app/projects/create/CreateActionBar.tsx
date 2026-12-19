"use client";

import { ChevronLeft, Loader2 } from "lucide-react";

import {
  ArrowRightIcon,
  CheckIcon,
  useAnimatedIcon,
} from "@/components/icons/animated";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/hooks/useHydrated";
import { cn } from "@/lib/utils";

export type AutosaveStatus = "idle" | "saving" | "saved" | "error" | "conflict";

const AUTOSAVE_LABEL: Record<AutosaveStatus, string> = {
  idle: "Autosave on",
  saving: "Saving...",
  saved: "Saved",
  error: "Save failed",
  conflict: "Unsaved",
};

/**
 * The flow's one action row. It floats above the page so Back and the primary
 * action stay reachable on long steps.
 */
export function CreateActionBar({
  isFinalStep,
  isSubmitting,
  backDisabled,
  primaryDisabled,
  autosaveStatus,
  blockedReason,
  publishedId,
  onBack,
  onPrimary,
}: {
  isFinalStep: boolean;
  isSubmitting: boolean;
  backDisabled: boolean;
  primaryDisabled: boolean;
  /** Null until this project has a draft that autosave writes to. */
  autosaveStatus: AutosaveStatus | null;
  /** Why the primary action is disabled, when the user can fix it. */
  blockedReason?: string;
  publishedId?: string;
  onBack: () => void;
  onPrimary: () => void;
}) {
  const hydrated = useHydrated();
  const continueIcon = useAnimatedIcon();
  const createIcon = useAnimatedIcon();

  return (
    <div
      className="bg-card sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-xl border p-2 shadow-md"
      data-hydrated={hydrated}
    >
      {autosaveStatus === "conflict" ? (
        <p
          role="alert"
          className="text-destructive basis-full p-1 text-sm wrap-anywhere"
        >
          This draft changed or was removed. Open Drafts and choose “Save as new
          draft” to keep your edits.
        </p>
      ) : null}
      {publishedId ? (
        <p
          role="alert"
          className="min-w-0 basis-full p-1 text-sm wrap-anywhere"
        >
          This project was already published. Changes and files from this
          attempt weren’t applied.{" "}
          <a
            className="font-semibold underline underline-offset-4"
            href={`/projects/${publishedId}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            View project in a new tab
          </a>
        </p>
      ) : null}
      {blockedReason ? (
        <p
          id="create-blocked-reason"
          role="alert"
          className="text-destructive max-h-32 min-w-0 basis-full overflow-y-auto p-1 text-sm wrap-anywhere"
        >
          {blockedReason}
        </p>
      ) : null}
      <Button
        variant="outline"
        onClick={onBack}
        disabled={!hydrated || backDisabled}
      >
        <ChevronLeft data-icon="inline-start" aria-hidden="true" />
        Back
      </Button>
      <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
        {autosaveStatus ? (
          <p
            role="status"
            className={cn(
              "truncate text-xs",
              autosaveStatus === "error" || autosaveStatus === "conflict"
                ? "text-destructive"
                : "text-muted-foreground",
            )}
          >
            {AUTOSAVE_LABEL[autosaveStatus]}
          </p>
        ) : null}
        {isFinalStep ? (
          <Button
            onClick={onPrimary}
            disabled={!hydrated || primaryDisabled}
            aria-describedby={
              blockedReason ? "create-blocked-reason" : undefined
            }
            {...createIcon.triggerProps}
          >
            {isSubmitting ? (
              <Loader2
                data-icon="inline-start"
                aria-hidden="true"
                className="animate-spin"
              />
            ) : (
              <CheckIcon
                ref={createIcon.ref}
                size={16}
                data-icon="inline-start"
                aria-hidden="true"
              />
            )}
            {isSubmitting ? "Creating..." : "Create project"}
          </Button>
        ) : (
          <Button
            onClick={onPrimary}
            disabled={!hydrated || primaryDisabled}
            {...continueIcon.triggerProps}
          >
            Continue
            <ArrowRightIcon
              ref={continueIcon.ref}
              size={16}
              data-icon="inline-end"
              aria-hidden="true"
            />
          </Button>
        )}
      </div>
    </div>
  );
}
