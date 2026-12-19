"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { joinOrganization } from "../actions";
import type { JoinReview } from "./access";
import { joinedOrganizationPath } from "./join-result";

export default function JoinConfirmation({
  review,
  onBack,
  onPendingChange,
  onComplete,
}: {
  review: JoinReview;
  onBack?: () => void;
  onPendingChange?: (value: boolean) => void;
  onComplete?: () => void;
}) {
  const router = useRouter();
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (locked.current) return;
    locked.current = true;
    setPending(true);
    onPendingChange?.(true);
    setError(null);
    try {
      const result = await joinOrganization(review.code, {
        organizationId: review.organization.id,
        userId: review.userId,
      });
      const path = joinedOrganizationPath(result);
      if (!path) {
        setError(
          result.error || "We couldn’t confirm your membership. Try again.",
        );
        return;
      }
      if (result.success)
        toast.success("You joined " + review.organization.name + ".");
      else
        toast.info(
          "You’re already a member of " + review.organization.name + ".",
        );
      onComplete?.();
      if (onBack) router.push(path);
      else router.replace(path);
    } catch {
      setError(
        "We couldn’t confirm your membership. Try again to check whether you joined.",
      );
    } finally {
      locked.current = false;
      setPending(false);
      onPendingChange?.(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-4 text-center">
      <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">
        {review.email ? (
          <>
            Joining as{" "}
            <strong className="text-foreground font-medium">
              {review.email}
            </strong>
            .
          </>
        ) : (
          "Joining with your signed-in account."
        )}{" "}
        Members can see you on the internal roster. New memberships start off
        the public list. You can opt in from your profile settings.
      </p>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <div className="grid gap-2">
        <Button type="button" disabled={pending} onClick={confirm}>
          {pending && <Spinner data-icon="inline-start" />}
          {pending ? "Joining…" : "Join organization"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => (onBack ? onBack() : router.replace("/organization"))}
        >
          {onBack ? "Use a different code" : "Cancel"}
        </Button>
      </div>
    </div>
  );
}
