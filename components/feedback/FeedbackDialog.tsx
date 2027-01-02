"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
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
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Lightbulb,
  AlertTriangle,
  MoreHorizontal,
  Loader2,
} from "lucide-react";
import { createFeedbackWriter } from "./general-feedback";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";

interface FeedbackDialogProps {
  onOpenChangeAction: (open: boolean) => void;
  initialType?: FeedbackType;
}

type FeedbackType = "issue" | "idea" | "other";

export function FeedbackDialog(props: FeedbackDialogProps) {
  const { user, loading } = useAuth();
  return (
    <FeedbackForm
      key={user?.id ?? "guest"}
      {...props}
      user={user}
      loading={loading}
    />
  );
}

function FeedbackForm({
  user,
  loading,
  onOpenChangeAction,
  initialType = "issue",
}: FeedbackDialogProps & Pick<ReturnType<typeof useAuth>, "user" | "loading">) {
  const active = React.useRef(false);
  React.useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const [selectedType, setSelectedType] =
    React.useState<FeedbackType>(initialType);
  const [save] = React.useState(createFeedbackWriter);
  const email = user?.email ?? "";
  const [title, setTitle] = React.useState("");
  const [feedback, setFeedback] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const feedbackTypes: Array<{
    id: FeedbackType;
    label: string;
    icon: typeof Lightbulb;
  }> = [
    { id: "issue", label: "Issue", icon: AlertTriangle },
    { id: "idea", label: "Idea", icon: Lightbulb },
    { id: "other", label: "Other", icon: MoreHorizontal },
  ];

  const handleSubmit = async () => {
    if (loading || isSubmitting) return;
    if (!user || !email) {
      toast.error("Authentication required", {
        description: "Please log in to send feedback.",
      });
      return;
    }

    if (!title.trim() || !feedback.trim()) {
      toast.error("Missing information", {
        description: "Please fill in all required fields.",
      });
      return;
    }

    if (title.length > 100) {
      toast.error("Title too long", {
        description: "Title must be 100 characters or less.",
      });
      return;
    }

    if (feedback.length > 2000) {
      toast.error("Feedback too long", {
        description: "Feedback must be 2000 characters or less.",
      });
      return;
    }

    setIsSubmitting(true);

    try {
      await save({
        userId: user.id,
        section: selectedType,
        email,
        title,
        message: feedback,
      });

      if (!active.current) return;
      toast.success("Feedback sent!", {
        description: "Thank you for your feedback. We'll review it soon.",
      });

      onOpenChangeAction(false);
    } catch {
      if (!active.current) return;
      toast.error("We couldn't confirm your feedback", {
        description:
          "Try again with the same details. Your message is still here.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!isSubmitting) onOpenChangeAction(open);
      }}
    >
      <DialogContent className="sm:max-w-lg" showCloseButton={!isSubmitting}>
        <DialogHeader>
          <DialogTitle>Send feedback</DialogTitle>
          <DialogDescription>
            Help us improve Let&apos;s Assist by sharing your thoughts, ideas,
            or reporting issues.
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4">
          <Field>
            <FieldTitle id="feedback-type-label">Feedback type</FieldTitle>
            <ToggleGroup
              aria-labelledby="feedback-type-label"
              disabled={isSubmitting}
              variant="outline"
              className="w-full"
              value={[selectedType]}
              onValueChange={(value) => {
                const next = value[0] as FeedbackType | undefined;
                if (next) setSelectedType(next);
              }}
            >
              {feedbackTypes.map((type) => {
                const Icon = type.icon;

                return (
                  <ToggleGroupItem
                    key={type.id}
                    value={type.id}
                    className="flex-1"
                  >
                    <Icon aria-hidden="true" />
                    {type.label}
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
          </Field>

          <Field>
            <FieldLabel htmlFor="title">Subject</FieldLabel>
            <Input
              id="title"
              disabled={isSubmitting}
              placeholder="What's on your mind?"
              value={title}
              onChange={(e) => setTitle(e.target.value.slice(0, 100))}
            />
          </Field>

          <Field>
            <div className="flex items-baseline justify-between gap-2">
              <FieldLabel htmlFor="feedback">Description</FieldLabel>
              <span className="text-muted-foreground text-xs tabular-nums">
                {feedback.length}/2000
              </span>
            </div>
            <Textarea
              id="feedback"
              disabled={isSubmitting}
              placeholder="Please include as much detail as possible..."
              value={feedback}
              onChange={(e) => setFeedback(e.target.value.slice(0, 2000))}
              className="min-h-30 resize-none"
            />
          </Field>
        </FieldGroup>

        <DialogFooter className="sm:items-center sm:justify-between">
          <div className="flex flex-col-reverse gap-2 sm:order-last sm:flex-row">
            <Button
              variant="outline"
              onClick={() => onOpenChangeAction(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={
                loading ||
                !email ||
                !title.trim() ||
                !feedback.trim() ||
                isSubmitting ||
                title.length > 100 ||
                feedback.length > 2000
              }
            >
              {isSubmitting && (
                <Loader2
                  data-icon="inline-start"
                  aria-hidden="true"
                  className="motion-safe:animate-spin"
                />
              )}
              Submit feedback
            </Button>
          </div>
          <p className="text-muted-foreground min-w-0 truncate text-sm">
            {email ? (
              <>
                Sending as{" "}
                <span className="text-foreground font-medium">{email}</span>
              </>
            ) : null}
          </p>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
