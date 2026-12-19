"use client";

import { Fragment, useRef, useState } from "react";
import Link from "next/link";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { Button } from "@/components/ui/button";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { saveNotificationPreferences } from "./actions";
import type { StoredPreferences, SaveResult } from "./preference-store";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSeparator,
  ItemTitle,
} from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/useAuth";

import {
  notificationPreferencesChanged,
  readNotificationPreferences,
  type NotificationPreferences,
} from "./preferences";

type PreferenceKey = keyof NotificationPreferences;

const UPDATE_TYPES: Array<{
  key: Exclude<PreferenceKey, "email_notifications">;
  id: string;
  title: string;
  description: string;
}> = [
  {
    key: "project_updates",
    id: "project-updates",
    title: "Project updates",
    description:
      "Updates about your projects and email invitations from groups you subscribe to.",
  },
  {
    key: "organization_updates",
    id: "organization-updates",
    title: "Organization updates",
    description:
      "In-app notices about posts, activities and records from your groups.",
  },
  {
    key: "feedback_requests",
    id: "feedback-requests",
    title: "Feedback requests",
    description: "Email surveys about using Let’s Assist after you volunteer.",
  },
  {
    key: "general",
    id: "general",
    title: "General",
    description: "Other optional updates in the app and by email.",
  },
];

function PreferenceRow({
  id,
  title,
  description,
  checked,
  disabled,
  onCheckedChange,
}: {
  id: string;
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <Item className="flex-nowrap">
      <ItemContent className="min-w-0">
        <ItemTitle className="line-clamp-none">
          <Label htmlFor={id}>{title}</Label>
        </ItemTitle>
        <ItemDescription id={`${id}-description`} className="line-clamp-none">
          {description}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <Switch
          id={id}
          checked={checked}
          disabled={disabled}
          onCheckedChange={onCheckedChange}
          aria-describedby={`${id}-description`}
        />
      </ItemActions>
    </Item>
  );
}

export function NotificationSettings({
  accountId,
  initial,
}: {
  accountId: string;
  initial: StoredPreferences;
}) {
  const { user, loading } = useAuth();
  const [original, setOriginal] = useState(initial);
  const [settings, setSettings] = useState(() =>
    readNotificationPreferences(initial ?? {}),
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState<
    Exclude<SaveResult, { ok: true }>["reason"] | null
  >(null);
  const pending = useRef(false);
  const baseline = readNotificationPreferences(original ?? {});
  const hasChanges = notificationPreferencesChanged(baseline, settings);

  if (loading)
    return (
      <Skeleton className="h-72 w-full" aria-label="Checking your account" />
    );
  if (user?.id !== accountId)
    return (
      <ReadLoadError
        title="Your account changed"
        description="Reload the settings for the current account."
      />
    );
  const handleChange = (key: PreferenceKey, value: boolean) => {
    if (pending.current) return;
    setSaved(false);
    setSettings((current) => ({ ...current, [key]: value }));
  };
  const blocked = problem !== null && problem !== "unavailable";
  async function saveSettings() {
    if (!hasChanges || pending.current || blocked) return;
    pending.current = true;
    setSaving(true);
    setProblem(null);
    setSaved(false);
    try {
      const result = await saveNotificationPreferences({
        accountId,
        original,
        desired: settings,
      });
      if (!result.ok) {
        setProblem(result.reason);
        return;
      }
      setSettings(readNotificationPreferences(result.row ?? {}));
      setOriginal(result.row);
      setSaved(true);
    } catch {
      setProblem("unavailable");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  function reset() {
    setSettings(baseline);
    setProblem(null);
    setSaved(false);
  }
  return (
    <SettingsSection
      title="Update preferences"
      description="Required account and security messages are independent of these settings."
      contentClassName="gap-0 px-0"
      footerHint={
        <span role="status">
          {saving
            ? "Saving preferences…"
            : hasChanges
              ? "Unsaved changes"
              : saved
                ? "Notification settings saved"
                : "No changes to save"}
        </span>
      }
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {hasChanges && !problem && (
            <Button disabled={saving} variant="outline" onClick={reset}>
              Discard
            </Button>
          )}
          <Button
            onClick={saveSettings}
            disabled={saving || blocked || !hasChanges}
          >
            {saving
              ? "Saving…"
              : problem === "unavailable"
                ? "Try saving again"
                : "Save changes"}
          </Button>
        </div>
      }
    >
      <PreferenceRow
        id="email-notifications"
        title="Email updates"
        description="Allow optional platform email for your selected topics."
        checked={settings.email_notifications}
        disabled={saving || blocked}
        onCheckedChange={(checked) =>
          handleChange("email_notifications", checked)
        }
      />
      {!settings.email_notifications && (
        <p role="status" className="text-muted-foreground px-4 pb-4 text-sm">
          Optional platform email is off. Your topic choices still apply in the
          app and will be used if you turn email back on.
        </p>
      )}
      <ItemSeparator className="my-0" />
      <h3 className="px-4 pt-4 text-sm font-medium">Update types</h3>
      <ItemGroup className="gap-0">
        {UPDATE_TYPES.map((type, index) => (
          <Fragment key={type.key}>
            {index > 0 && <ItemSeparator className="my-0" />}
            <PreferenceRow
              id={type.id}
              title={type.title}
              description={type.description}
              checked={settings[type.key]}
              disabled={saving || blocked}
              onCheckedChange={(checked) => handleChange(type.key, checked)}
            />
          </Fragment>
        ))}
      </ItemGroup>
      <p className="text-muted-foreground px-4 pt-2 text-sm">
        To change which groups appear on Home or your dashboard, go to{" "}
        <Link
          className="text-primary underline underline-offset-4"
          href="/account/plugins"
        >
          organization content
        </Link>
        .
      </p>
      {problem && (
        <div className="px-4 pt-3">
          <Alert variant="warning">
            <AlertTitle>
              {problem === "conflict"
                ? "A preference changed in another session"
                : problem === "account"
                  ? "Your account changed"
                  : "Your changes couldn’t be confirmed"}
            </AlertTitle>
            <AlertDescription>
              {blocked
                ? "Reload the latest preferences before saving again."
                : "Try saving again or reload to check which changes were saved."}
              <button
                type="button"
                className="w-fit font-medium underline"
                onClick={() => window.location.reload()}
              >
                Reload preferences
              </button>
            </AlertDescription>
          </Alert>
        </div>
      )}
    </SettingsSection>
  );
}
