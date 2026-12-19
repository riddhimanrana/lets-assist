"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button-variants";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { CheckCircle2, XCircle } from "lucide-react";
import { InviteCard, InviteShell } from "../InviteCard";
import { acceptInvitation } from "@/app/organization/[id]/admin/actions";
import type { InvitationAcceptancePreview } from "@/types/invitation";
import { createClient } from "@/lib/supabase/client";

interface InviteAcceptClientProps {
  invitation: InvitationAcceptancePreview;
  token: string;
}

export default function InviteAcceptClient({
  invitation,
  token,
}: InviteAcceptClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);

  const org = invitation.organization;
  const invitedEmail = invitation.email?.trim() || "";

  const query = new URLSearchParams({ invite_token: token });
  const authLinks = { login: `/login?${query}`, signup: `/signup?${query}` };

  const isExpired = new Date(invitation.expires_at) < new Date();
  const isAlreadyUsed = invitation.status !== "pending";

  useEffect(() => {
    const supabase = createClient();
    let initial = true;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      initial = false;
      setIsAuthenticated(Boolean(session?.user));
    });
    void supabase.auth
      .getUser()
      .then(({ data }) => {
        if (initial) setIsAuthenticated(Boolean(data.user));
      })
      .catch(() => {
        if (initial) setIsAuthenticated(false);
      });
    return () => {
      initial = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!destination) return;
    const timer = setTimeout(() => router.push(destination), 1500);
    return () => clearTimeout(timer);
  }, [destination, router]);

  const handleAccept = () => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await acceptInvitation(token);
        if (result.success)
          setDestination(
            result.redirectUrl ||
              (org ? `/organization/${org.username}` : "/home"),
          );
        else
          setError(
            result.error ||
              "Couldn’t accept this invitation. Please try again.",
          );
      } catch {
        setError(
          "Couldn’t confirm your invitation. Check your organizations before retrying.",
        );
      }
    });
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  };

  // Show loading while checking auth
  if (isAuthenticated === null) {
    return (
      <InviteShell>
        <Spinner className="text-muted-foreground size-6" />
      </InviteShell>
    );
  }

  // Show success state
  if (destination) {
    return (
      <InviteShell>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CheckCircle2 className="text-success" />
            </EmptyMedia>
            <EmptyTitle role="heading" aria-level={1}>
              Welcome to {org?.name}!
            </EmptyTitle>
            <EmptyDescription>
              Your invitation was accepted. Redirecting you now...
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </InviteShell>
    );
  }

  // Show error state for expired/used invitations
  if (isExpired || isAlreadyUsed) {
    return (
      <InviteShell>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <XCircle />
            </EmptyMedia>
            <EmptyTitle role="heading" aria-level={1}>
              {isExpired ? "Invitation expired" : "Invitation already used"}
            </EmptyTitle>
            <EmptyDescription>
              {isExpired
                ? "This invitation has expired. Please contact the organization administrator for a new invitation."
                : `This invitation has already been ${invitation.status}.`}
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

  return (
    <InviteShell>
      <InviteCard
        organization={
          org ? { ...org, logo_url: org.logo_url ?? null } : undefined
        }
        badge={
          <Badge
            variant={invitation.role === "staff" ? "default" : "secondary"}
            className="capitalize"
          >
            {invitation.role}
          </Badge>
        }
        description={
          invitation.role === "staff"
            ? "As a staff member, you'll be able to verify volunteer hours and help manage organization activities."
            : "As a member, you'll be able to take part in volunteer opportunities and track your community service hours."
        }
        footer={
          isAuthenticated ? (
            <>
              <Button onClick={handleAccept} disabled={isPending}>
                {isPending ? (
                  <>
                    <Spinner data-icon="inline-start" />
                    Accepting...
                  </>
                ) : (
                  "Accept Invitation"
                )}
              </Button>
              <Link className={buttonVariants({ variant: "outline" })} href="/">
                Not now
              </Link>
            </>
          ) : (
            <>
              <Link
                className={buttonVariants()}
                prefetch={false}
                href={authLinks.login}
              >
                Sign in
              </Link>
              <Link
                className={buttonVariants({ variant: "outline" })}
                prefetch={false}
                href={authLinks.signup}
              >
                Sign up
              </Link>
            </>
          )
        }
      >
        <p className="text-muted-foreground text-center text-sm">
          Invitation expires {formatDate(invitation.expires_at)}
        </p>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {!isAuthenticated && (
          <Alert>
            <AlertDescription>
              Please sign in or create an account with{" "}
              <strong>{invitedEmail}</strong> to accept this invitation.
            </AlertDescription>
          </Alert>
        )}
      </InviteCard>
    </InviteShell>
  );
}
