import { Metadata } from "next";
import Link from "next/link";
import { getInvitationByToken } from "@/app/organization/[id]/admin/actions";
import { CircleX } from "lucide-react";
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

type Props = {
  searchParams: Promise<{ token?: string }>;
};

// A link preview should not disclose a private organization or perform a
// second lookup with the same capability.
export const metadata: Metadata = {
  title: "Organization invitation",
  description: "Review an invitation to join an organization on Let's Assist.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function InviteAcceptPage({ searchParams }: Props) {
  const { token } = await searchParams;

  const invitation =
    typeof token === "string" ? await getInvitationByToken(token) : null;

  if (!invitation || !token) {
    return (
      <InviteShell>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CircleX />
            </EmptyMedia>
            <EmptyTitle role="heading" aria-level={1}>
              Invitation Not Found
            </EmptyTitle>
            <EmptyDescription>
              This link may have expired, been canceled or already been used.
              Ask the organizer for a new invitation.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Link className={buttonVariants()} href="/">
              Go to homepage
            </Link>
          </EmptyContent>
        </Empty>
      </InviteShell>
    );
  }

  return <InviteAcceptClient invitation={invitation} token={token} />;
}
