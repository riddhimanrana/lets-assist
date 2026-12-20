"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { acceptInvitation } from "@/app/organization/[id]/admin/actions";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { useHydrated } from "@/hooks/useHydrated";
import {
  invitationPath,
  type InvitationPreview,
} from "@/lib/organization/invitation-preview";
import { createClient } from "@/lib/supabase/client";
import { InviteCard, InviteShell } from "../InviteCard";
import { SwitchAccountButton } from "./SwitchAccountButton";

interface InviteAcceptClientProps {
  invitation: Extract<InvitationPreview, { role: string }>;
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
  const { organization, role, state, accountEmail, expiresAt } = invitation;
  const hydrated = useHydrated();
  const returnPath = invitationPath(token);
  const authQuery = new URLSearchParams({ redirect: returnPath });

  // A different tab may sign in or switch accounts while this page is open.
  useEffect(() => {
    const {
      data: { subscription },
    } = createClient().auth.onAuthStateChange((event, session) => {
      if (
        (event === "SIGNED_IN" && session?.user.email !== accountEmail) ||
        (event === "SIGNED_OUT" && state !== "signed-out") ||
        event === "USER_UPDATED"
      )
        router.refresh();
    });
    return () => subscription.unsubscribe();
  }, [accountEmail, router, state]);

  useEffect(() => {
    if (!destination) return;
    const timer = window.setTimeout(() => router.replace(destination), 1500);
    return () => window.clearTimeout(timer);
  }, [destination, router]);

  function handleAccept() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await acceptInvitation(token);
        if (result.success) {
          setDestination(
            result.redirectUrl || `/organization/${organization.username}`,
          );
        } else {
          setError(
            result.error || "We could not accept your invitation. Try again.",
          );
        }
      } catch {
        setError(
          "We could not confirm your membership. Check your connection and try again.",
        );
      }
    });
  }

  if (destination) {
    return (
      <InviteShell>
        <Empty role="status">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CheckCircle2 className="text-success" />
            </EmptyMedia>
            <EmptyTitle role="heading" aria-level={1}>
              Welcome to {organization.name}!
            </EmptyTitle>
            <EmptyDescription>
              Invitation accepted. Opening your organization…
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Link className={buttonVariants()} href={destination}>
              Continue
            </Link>
          </EmptyContent>
        </Empty>
      </InviteShell>
    );
  }

  return (
    <InviteShell>
      <InviteCard
        organization={organization}
        badge={
          <Badge
            variant={role === "staff" ? "default" : "secondary"}
            className="capitalize"
          >
            {role}
          </Badge>
        }
        description={
          role === "staff"
            ? "Help manage volunteer projects and verify service hours as a staff member."
            : "Find volunteer opportunities and track your service hours with this organization."
        }
        footer={
          state === "signed-out" ? (
            <>
              <Link className={buttonVariants()} href={`/login?${authQuery}`}>
                Sign in
              </Link>
              <Link
                className={buttonVariants({ variant: "outline" })}
                href={`/signup?${authQuery}`}
              >
                Create account
              </Link>
            </>
          ) : (
            <>
              {state === "ready" ? (
                <Button
                  onClick={handleAccept}
                  disabled={isPending || !hydrated}
                >
                  {isPending ? (
                    <>
                      <Spinner data-icon="inline-start" />
                      Accepting…
                    </>
                  ) : (
                    "Accept Invitation"
                  )}
                </Button>
              ) : (
                <SwitchAccountButton
                  returnPath={returnPath}
                  variant="default"
                />
              )}
              <Link
                className={buttonVariants({ variant: "outline" })}
                href="/organization"
              >
                Not now
              </Link>
            </>
          )
        }
      >
        {state === "wrong-account" ? (
          <Alert>
            <AlertDescription className="wrap-anywhere">
              {accountEmail ? `You are signed in as ${accountEmail}. ` : ""}
              This invitation is for a different account. Switch to the email
              address that received it.
            </AlertDescription>
          </Alert>
        ) : (
          <p className="text-center text-sm wrap-anywhere">
            {state === "ready"
              ? `Signed in as ${accountEmail}`
              : "Use the email address that received this invitation."}
          </p>
        )}
        <p className="text-muted-foreground text-center text-sm">
          Expires{" "}
          <time dateTime={expiresAt}>
            {new Date(expiresAt).toLocaleString("en-US", {
              year: "numeric",
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
              timeZoneName: "short",
              timeZone: hydrated ? undefined : "UTC",
            })}
          </time>
        </p>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </InviteCard>
    </InviteShell>
  );
}
