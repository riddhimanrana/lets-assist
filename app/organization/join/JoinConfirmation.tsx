"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { organizationJoinPath } from "@/lib/organization/join-code";
import { joinOrganization } from "../actions";
import { InviteCard, type InviteOrganization } from "./InviteCard";
import { SwitchAccountButton } from "./invite/SwitchAccountButton";
import { joinedOrganizationPath } from "./join-result";

export default function JoinConfirmation({
  organization,
  code,
  userId,
  email,
  membershipStatus,
}: {
  organization: InviteOrganization & { id: string; username: string };
  code: string;
  userId: string;
  email?: string;
  membershipStatus: string | null;
}) {
  const router = useRouter();
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string>();
  const active = membershipStatus === "active";
  const returnPath = organizationJoinPath({
    code,
    organizationId: organization.id,
  });
  async function confirm() {
    if (joining) return;
    setJoining(true);
    setError(undefined);
    try {
      const result = await joinOrganization(code, {
        organizationId: organization.id,
        userId,
      });
      const destination = joinedOrganizationPath(result);
      if (destination) {
        if (result.success) toast.success(`You joined ${organization.name}.`);
        router.replace(destination);
        return;
      }
      setError(
        result.error ?? "We could not verify your membership. Try again.",
      );
    } catch {
      setError(
        "We could not confirm your membership. Check your connection and try again.",
      );
    }
    setJoining(false);
  }

  return (
    <InviteCard
      organization={organization}
      title={membershipStatus ? organization.name : undefined}
      description={
        active
          ? "You are already a member."
          : membershipStatus === "pending"
            ? "Your membership is waiting for approval. Ask your organizer if you need help."
            : membershipStatus
              ? "Your membership is inactive. Ask an administrator to restore your access."
              : "Joining adds you to the member list. You can sign up for volunteer projects separately."
      }
      footer={
        <>
          {active && (
            <Link
              className={buttonVariants()}
              replace
              href={`/organization/${encodeURIComponent(organization.username)}`}
            >
              Open organization
            </Link>
          )}
          {!membershipStatus && (
            <Button disabled={joining} onClick={confirm}>
              {joining && <Spinner data-icon="inline-start" />}
              {joining ? "Joining…" : "Join organization"}
            </Button>
          )}
          {!joining && (
            <>
              <SwitchAccountButton returnPath={returnPath} />
              <Link
                className={buttonVariants({ variant: "ghost" })}
                replace
                href="/organization/join"
              >
                Use another code
              </Link>
            </>
          )}
        </>
      }
    >
      {email && (
        <p className="text-center text-sm">
          Signed in as{" "}
          <strong className="font-medium wrap-anywhere">{email}</strong>
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </InviteCard>
  );
}
