"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { savePreference, type PreferenceFormState } from "./actions";

export function EventEmailPreference({
  accountId,
  address,
  paused,
  organizationId,
  organizationName,
  initial,
}: {
  accountId: string;
  address: string;
  paused: string[] | null;
  organizationId: string;
  organizationName: string;
  initial: PreferenceFormState;
}) {
  const [preference, submit, busy] = useActionState(savePreference, initial);
  return (
    <SettingsSection
      title="Event announcements"
      description={
        <>
          Invitations to volunteer at {organizationName} events go to{" "}
          <span className="[overflow-wrap:anywhere]">{address}</span>.
        </>
      }
      footer={
        <form action={submit}>
          <input type="hidden" name="expectedAccountId" value={accountId} />
          <input type="hidden" name="expectedEmail" value={address} />
          <input type="hidden" name="organizationId" value={organizationId} />
          <input type="hidden" name="requestId" value={preference.requestId} />
          <input
            type="hidden"
            name="subscribed"
            value={String(!preference.subscribed)}
          />
          <Button
            type="submit"
            className="max-w-full whitespace-normal h-auto min-h-9"
            variant={preference.subscribed ? "outline" : "default"}
            disabled={
              busy || (!preference.canSubscribe && !preference.subscribed)
            }
          >
            {busy
              ? "Saving…"
              : preference.error
                ? "Retry this change"
                : preference.subscribed
                  ? "Unsubscribe"
                  : "Subscribe to event emails"}
          </Button>
        </form>
      }
    >
      <div className="grid min-w-0 gap-2 text-sm">
        <p role="status" className="font-medium">
          {preference.error
            ? "Subscription status unconfirmed."
            : !preference.canSubscribe
              ? "This address is currently ineligible for event emails."
              : (preference.notice ??
                (preference.subscribed
                  ? "You’re subscribed."
                  : "You’re unsubscribed."))}
        </p>
        <p className="text-muted-foreground">
          {paused === null
            ? "We couldn’t check your account settings. "
            : paused.length
              ? `Your account pauses these emails while ${paused.join(" and ")} ${paused.length === 1 ? "is" : "are"} off. Your subscription choice stays saved. `
              : "These invitations also depend on Email updates and Project updates. "}
          <Link
            href="/account/notifications"
            className="text-primary underline underline-offset-4"
          >
            Review notification settings
          </Link>
        </p>
      </div>
      {preference.error && (
        <p role="alert" className="text-destructive text-sm">
          {preference.error}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </p>
      )}
    </SettingsSection>
  );
}
