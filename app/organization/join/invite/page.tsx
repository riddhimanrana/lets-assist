import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, CircleX } from "lucide-react";
import { getInvitationByToken } from "@/app/organization/[id]/admin/actions";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { InviteShell } from "../InviteCard";
import InviteAcceptClient from "./InviteAcceptClient";

export const metadata: Metadata = {
  title: "Organization invitation",
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

const messages = {
  missing: {
    title: "Invitation Not Found",
    detail:
      "Open the latest invitation email, or ask the organizer for a new link.",
  },
  expired: {
    title: "Invitation expired",
    detail: "Ask the organizer to send a new invitation to your email address.",
  },
  cancelled: {
    title: "Invitation cancelled",
    detail:
      "This link is no longer active. Contact the organizer if you still need access.",
  },
  used: {
    title: "Invitation already accepted",
    detail:
      "Sign in with the account you used to accept this invitation to find the organization.",
  },
  accepted: {
    title: "Invitation accepted",
    detail:
      "You have already accepted this invitation. If you need access again, contact an administrator.",
  },
};

export default async function InviteAcceptPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const search = await searchParams;
  const token = typeof search.token === "string" ? search.token : "";
  const invitation = token ? await getInvitationByToken(token) : null;

  if (invitation?.state === "unavailable") {
    return (
      <InviteShell>
        <ReadLoadError
          className="max-w-sm"
          title="We couldn't check your invitation"
        />
      </InviteShell>
    );
  }

  if (invitation && "organization" in invitation) {
    return (
      <InviteAcceptClient key={token} invitation={invitation} token={token} />
    );
  }

  const accepted = invitation?.state === "accepted";
  const message = messages[invitation?.state ?? "missing"];
  return (
    <InviteShell>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            {accepted ? <CheckCircle2 /> : <CircleX />}
          </EmptyMedia>
          <EmptyTitle role="heading" aria-level={1}>
            {message.title}
          </EmptyTitle>
          <EmptyDescription>{message.detail}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Link
            className={buttonVariants()}
            href={
              accepted
                ? `/organization/${invitation.username}`
                : "/organization"
            }
          >
            {accepted ? "Open organization" : "View organizations"}
          </Link>
        </EmptyContent>
      </Empty>
    </InviteShell>
  );
}
