"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { previewOrganizationJoin } from "@/app/organization/actions";
import JoinConfirmation from "@/app/organization/join/JoinConfirmation";
import type { JoinReview } from "@/app/organization/join/access";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

type Props = {
  organization?: { id: string; name: string; username?: string | null };
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

/** Both public profiles and the directory review the group before enrolling. */
export function JoinOrganizationCodeDialog({
  organization,
  open,
  onOpenChange,
}: Props) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const valid = /^[0-9]{6}$/.test(joinCode);
  const invalidFormat = joinCode.length > 6 || /[^0-9]/.test(joinCode);
  const [review, setReview] = useState<JoinReview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [requiresLogin, setRequiresLogin] = useState(false);
  const [pending, setPending] = useState(false);
  const checking = useRef(false);
  const formId = useId();
  const descriptionId = useId();
  const reset = () => {
    setJoinCode("");
    setError(null);
    setRequiresLogin(false);
    setReview(null);
  };
  function changeOpen(next: boolean) {
    if (!next) reset();
    setInternalOpen(next);
    onOpenChange?.(next);
  }
  async function checkCode() {
    if (checking.current || !valid) return;
    checking.current = true;
    setPending(true);
    setError(null);
    setRequiresLogin(false);
    try {
      const result = await previewOrganizationJoin(joinCode, organization?.id);
      if (result.review) {
        setReview(result.review);
        setJoinCode("");
        return;
      }
      setError(result.error);
      setRequiresLogin(result.requiresLogin);
    } catch {
      setError("We couldn’t check that code. Try again.");
    } finally {
      checking.current = false;
      setPending(false);
    }
  }
  const from = organization
    ? "/organization/" + (organization.username || organization.id)
    : "/organization";
  return (
    <Dialog
      open={open ?? internalOpen}
      onOpenChange={(next) => {
        if (!pending) changeOpen(next);
      }}
    >
      {!organization && (
        <DialogTrigger
          render={<Button variant="outline">Join with code</Button>}
        />
      )}
      <DialogContent className="sm:max-w-sm">
        <DialogHeader className="min-w-0">
          <DialogTitle className="pr-5 [overflow-wrap:anywhere]">
            {review
              ? "Join " + review.organization.name + "?"
              : organization
                ? "Join " + organization.name
                : "Join an organization"}
          </DialogTitle>
          <DialogDescription
            id={descriptionId}
            className="[overflow-wrap:anywhere]"
          >
            {review
              ? "@" + review.organization.username
              : "Enter the six-digit code from the organization’s administrator. You’ll review the group before joining."}
          </DialogDescription>
        </DialogHeader>
        {review ? (
          <JoinConfirmation
            review={review}
            onBack={reset}
            onPendingChange={setPending}
            onComplete={() => changeOpen(false)}
          />
        ) : (
          <>
            <form
              id={formId}
              className="grid min-w-0 justify-items-center gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void checkCode();
              }}
            >
              <Input
                type="text"
                autoComplete="off"
                inputMode="numeric"
                placeholder="000000"
                className="h-12 w-full max-w-56 text-center font-mono text-xl tracking-[0.32em] tabular-nums md:text-xl"
                value={joinCode}
                onChange={(event) => {
                  setJoinCode(event.target.value.replace(/[\s-]/g, ""));
                  setError(null);
                  setRequiresLogin(false);
                }}
                aria-label="Join code"
                aria-describedby={
                  descriptionId +
                  (invalidFormat || error ? " " + formId + "-error" : "")
                }
                aria-invalid={invalidFormat || Boolean(error)}
                disabled={pending}
              />
              {(invalidFormat || error) && (
                <p
                  id={formId + "-error"}
                  role="alert"
                  className="text-destructive text-sm"
                >
                  {invalidFormat ? "Enter exactly six digits." : error}
                </p>
              )}
            </form>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => changeOpen(false)}
              >
                Cancel
              </Button>
              {requiresLogin ? (
                <Link
                  href={"/login?redirect=" + encodeURIComponent(from)}
                  className={buttonVariants()}
                >
                  Sign in
                </Link>
              ) : (
                <Button
                  type="submit"
                  form={formId}
                  disabled={pending || !valid}
                >
                  {pending && <Spinner data-icon="inline-start" />}
                  {pending ? "Checking…" : "Review organization"}
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
