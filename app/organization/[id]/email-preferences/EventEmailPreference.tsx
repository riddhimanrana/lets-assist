"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { savePreference, type PreferenceFormState } from "./actions";

export function EventEmailPreference({
  organizationId,
  organizationName,
  initial,
}: {
  organizationId: string;
  organizationName: string;
  initial: PreferenceFormState;
}) {
  const [preference, submit, busy] = useActionState(savePreference, initial);
  return (
    <SettingsSection
      title="Event announcements"
      description={`Invitations from ${organizationName} are on by default. Your account email settings still apply.`}
      footer={
        <form action={submit}>
          <input type="hidden" name="organizationId" value={organizationId} />
          <input type="hidden" name="requestId" value={preference.requestId} />
          <input
            type="hidden"
            name="subscribed"
            value={String(!preference.subscribed)}
          />
          <Button
            type="submit"
            variant={preference.subscribed ? "outline" : "default"}
            disabled={
              busy || (!preference.canSubscribe && !preference.subscribed)
            }
          >
            {busy
              ? "Saving…"
              : preference.subscribed
                ? "Turn off event emails"
                : "Turn on event emails"}
          </Button>
        </form>
      }
    >
      <p className="text-sm">
        {preference.subscribed
          ? "Event emails are on."
          : preference.canSubscribe
            ? "Event emails are off."
            : "This address is currently ineligible for event emails."}
      </p>
      {preference.notice && (
        <p role="status" className="text-sm">
          {preference.notice}
        </p>
      )}
      {preference.error && (
        <p role="alert" className="text-destructive text-sm">
          {preference.error}
        </p>
      )}
    </SettingsSection>
  );
}
