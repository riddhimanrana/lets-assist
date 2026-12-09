"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { setMyOutreachPreference } from "../outreach/actions";
import { outreachData } from "../outreach/outreach-form";

type Preference = { subscribed: boolean; canSubscribe: boolean };
export function EventEmailPreference({
  organizationId,
  organizationName,
  initial,
}: {
  organizationId: string;
  organizationName: string;
  initial: Preference;
}) {
  const [preference, setPreference] = useState(initial);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retryId, setRetryId] = useState("");
  async function save() {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    const key = retryId || crypto.randomUUID();
    setRetryId(key);
    try {
      const result = await setMyOutreachPreference(
        outreachData(organizationId, {
          subscribed: String(!preference.subscribed),
          requestId: key,
        }),
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setPreference(result.data);
      setRetryId("");
      setNotice(
        result.data.subscribed ? "You’re subscribed." : "You’re unsubscribed.",
      );
    } catch {
      setError("Could not save this preference. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsSection
      title="Event announcements"
      description={`Receive invitations to volunteer at ${organizationName} events at your account email address.`}
      footer={
        <Button
          variant={preference.subscribed ? "outline" : "default"}
          disabled={
            busy || (!preference.canSubscribe && !preference.subscribed)
          }
          onClick={save}
        >
          {busy
            ? "Saving…"
            : preference.subscribed
              ? "Unsubscribe"
              : "Subscribe to event emails"}
        </Button>
      }
    >
      <p className="text-sm">
        {preference.subscribed
          ? "Event emails are on."
          : preference.canSubscribe
            ? "Event emails are off."
            : "This address is currently ineligible for event emails."}
      </p>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </SettingsSection>
  );
}
