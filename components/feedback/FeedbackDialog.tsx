"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { AlertTriangle, Lightbulb, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Spinner } from "@/components/ui/spinner";
import { useAuth } from "@/hooks/useAuth";
import { saveGeneralFeedback } from "@/app/feedback/general";
import {
  feedbackLimits,
  feedbackTypes,
  uncertainFeedback,
  type FeedbackResult,
  type FeedbackType,
} from "@/lib/feedback/general";

interface FeedbackDialogProps {
  onOpenChangeAction: (open: boolean) => void;
  initialType?: FeedbackType;
}

const choices = {
  issue: {
    label: "Issue",
    icon: AlertTriangle,
    prompt: "Which step failed, what did you expect, and what happened?",
  },
  idea: {
    label: "Idea",
    icon: Lightbulb,
    prompt:
      "What would you like to do? Describe a time this would have helped.",
  },
  other: {
    label: "Other",
    icon: MoreHorizontal,
    prompt: "What would you like the team to know?",
  },
};

export function FeedbackDialog(props: FeedbackDialogProps) {
  const { user, loading } = useAuth();
  if (user?.email)
    return (
      <FeedbackForm
        key={user.id}
        {...props}
        actor={user.id}
        email={user.email}
      />
    );
  return (
    <Dialog open onOpenChange={props.onOpenChangeAction}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send feedback</DialogTitle>
          <DialogDescription role="status">
            {loading
              ? "Checking your account…"
              : "Sign in to send feedback. For help getting back into your account, email support."}
          </DialogDescription>
        </DialogHeader>
        {!loading && (
          <DialogFooter>
            <a
              href="mailto:support@lets-assist.com"
              className={buttonVariants({ variant: "outline" })}
            >
              Email support
            </a>
            <Link
              href="/login?redirect=%2Fcontact%23support"
              className={buttonVariants()}
            >
              Sign in
            </Link>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function FeedbackForm({
  onOpenChangeAction,
  initialType = "issue",
  actor,
  email,
}: FeedbackDialogProps & { actor: string; email: string }) {
  const [section, setSection] = useState<FeedbackType>(initialType);
  const [title, setTitle] = useState("");
  const [feedback, setFeedback] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<Exclude<
    FeedbackResult,
    { status: "saved" }
  > | null>(null);
  const submittingRef = useRef(false);
  const receipt = useRef<string | null>(null);
  const retry = failure?.status === "uncertain";
  const locked = submitting || retry;
  const canSubmit = Boolean(title.trim() && feedback.trim());
  function changeDraft() {
    setFailure(null);
    receipt.current = null;
  }
  function close() {
    if (!submittingRef.current) onOpenChangeAction(false);
  }
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      receipt.current ??= crypto.randomUUID();
      const result = await saveGeneralFeedback({
        actor,
        id: receipt.current,
        section,
        title,
        feedback,
      });
      if (result.status !== "saved") {
        setFailure(result);
        return;
      }
      toast.success("Feedback received", {
        description: "Thank you for helping improve Let’s Assist.",
      });
      onOpenChangeAction(false);
    } catch {
      setFailure({ status: "uncertain", error: uncertainFeedback });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        showCloseButton={!submitting}
        className="grid-cols-[minmax(0,1fr)] sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>Send feedback</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            The Let’s Assist team will see your feedback and account email,{" "}
            {email}.
          </DialogDescription>
        </DialogHeader>
        <form
          method="post"
          onSubmit={send}
          className="grid min-w-0 grid-cols-1 gap-5"
          aria-busy={submitting}
        >
          <FieldGroup className="gap-4">
            <Field>
              <FieldTitle id="feedback-type-label">Feedback type</FieldTitle>
              <ToggleGroup
                aria-labelledby="feedback-type-label"
                variant="outline"
                className="w-full min-w-0"
                value={[section]}
                disabled={locked}
                onValueChange={([value]) => {
                  const choice = feedbackTypes.find((type) => type === value);
                  if (choice && !locked) {
                    setSection(choice);
                    changeDraft();
                  }
                }}
              >
                {feedbackTypes.map((type) => {
                  const { label, icon: Icon } = choices[type];
                  return (
                    <ToggleGroupItem
                      key={type}
                      value={type}
                      className="min-w-0 flex-1 max-sm:px-2"
                    >
                      <Icon aria-hidden="true" className="max-sm:hidden" />
                      {label}
                    </ToggleGroupItem>
                  );
                })}
              </ToggleGroup>
            </Field>
            <Field>
              <FieldLabel htmlFor="feedback-title">Subject</FieldLabel>
              <Input
                id="feedback-title"
                autoComplete="off"
                required
                readOnly={locked}
                maxLength={feedbackLimits.title}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  changeDraft();
                }}
              />
            </Field>
            <Field>
              <div className="flex items-baseline justify-between gap-2">
                <FieldLabel htmlFor="feedback-description">
                  Description
                </FieldLabel>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {feedback.length}/{feedbackLimits.feedback}
                </span>
              </div>
              <Textarea
                id="feedback-description"
                value={feedback}
                placeholder={choices[section].prompt}
                aria-describedby="feedback-privacy"
                maxLength={feedbackLimits.feedback}
                readOnly={locked}
                required
                onChange={(e) => {
                  setFeedback(e.target.value);
                  changeDraft();
                }}
                className="field-sizing-fixed min-h-32 resize-y"
              />
              <FieldDescription id="feedback-privacy">
                Leave out passwords, invitation links and other people’s
                personal details.
              </FieldDescription>
            </Field>
          </FieldGroup>
          {failure && (
            <p className="text-destructive text-sm" role="alert">
              {failure.error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit || submitting}>
              {submitting && (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              )}
              {submitting
                ? "Submitting…"
                : retry
                  ? "Retry feedback"
                  : "Submit feedback"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
