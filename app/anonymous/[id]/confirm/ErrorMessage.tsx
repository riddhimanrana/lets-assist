import { CircleAlert } from "lucide-react";

import { CompassIcon } from "@/components/icons/animated";
import { AnimatedLinkButton } from "@/components/projects/AnimatedLinkButton";
import { NoticePage } from "@/components/projects/NoticePage";

interface ErrorMessageProps {
  message?: string; // Optional specific error message
}

export function ErrorMessage({ message }: ErrorMessageProps) {
  const defaultMessage =
    "We couldn't confirm your signup. The confirmation link might be invalid, expired, or already used.";

  return (
    <NoticePage
      icon={<CircleAlert aria-hidden="true" />}
      tone="destructive"
      title="We couldn’t confirm your signup"
      description={message || defaultMessage}
      actions={
        <AnimatedLinkButton href="/projects" icon={CompassIcon}>
          Browse projects
        </AnimatedLinkButton>
      }
    >
      <p className="text-muted-foreground text-sm">
        Open the latest confirmation email or contact the project coordinator
        for help.
      </p>
    </NoticePage>
  );
}
