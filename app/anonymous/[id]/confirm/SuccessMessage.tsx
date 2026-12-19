import Link from "next/link";
import { CircleCheck } from "lucide-react";

import { ArrowRightIcon } from "@/components/icons/animated";
import { AnimatedLinkButton } from "@/components/projects/AnimatedLinkButton";
import { NoticePage } from "@/components/projects/NoticePage";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

interface SuccessMessageProps {
  anonymousSignupId: string;
  anonymousAccessToken: string;
}

export function SuccessMessage({
  anonymousSignupId,
  anonymousAccessToken,
}: SuccessMessageProps) {
  return (
    <NoticePage
      icon={<CircleCheck aria-hidden="true" />}
      tone="success"
      title="Email confirmed"
      description="Open your guest profile to check each shift, see the schedule or cancel a signup."
      actions={
        <>
          <AnimatedLinkButton
            href={`/anonymous/${anonymousSignupId}?token=${encodeURIComponent(anonymousAccessToken)}`}
            prefetch={false}
            icon={ArrowRightIcon}
            iconPosition="inline-end"
          >
            View signup details
          </AnimatedLinkButton>
          <Link
            href="/projects"
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            Find another project
          </Link>
        </>
      }
    />
  );
}
