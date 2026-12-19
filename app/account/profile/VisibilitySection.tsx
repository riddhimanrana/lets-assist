"use client";

import { useEffect, useRef, useState } from "react";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import type { UserProfile } from "@/hooks/useUserProfile";
import type { ProfileVisibility } from "@/types";
import { updateProfileVisibility } from "./actions";

interface VisibilitySectionProps {
  profile: UserProfile | null;
  isProfileLoading: boolean;
  isDataLoading: boolean;
}

const audiences = [
  {
    value: "private",
    label: "Private",
    detail:
      "Only you and organization admins in your groups can open this profile.",
  },
  {
    value: "organization_only",
    label: "My organizations",
    detail:
      "You and people who share an active organization membership with you can open this profile.",
  },
  {
    value: "public",
    label: "Public",
    detail:
      "Anyone can see your name, photo, public projects, public roster activity and listed memberships.",
  },
] as const;

type Choice = { from: ProfileVisibility | null; to: ProfileVisibility };

export function VisibilitySection({
  profile,
  isProfileLoading,
  isDataLoading,
}: VisibilitySectionProps) {
  const [saved, setSaved] = useState(profile?.profile_visibility ?? null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    if (isProfileLoading) return;
    setSaved(profile?.profile_visibility ?? null);
  }, [profile?.profile_visibility, isProfileLoading]);

  // Keyboard navigation through the choices must never make a page public.
  // Keep the version the member saw until an explicit save or discard.
  const stale = !!choice && saved !== choice.from && saved !== choice.to;
  const disabled = isDataLoading || !profile || isSaving || !!problem;
  function choose(value: unknown) {
    const audience = audiences.find((option) => option.value === value);
    if (!audience || disabled || stale) return;
    setMessage("");
    setChoice(
      audience.value === saved ? null : { from: saved, to: audience.value },
    );
  }

  async function save() {
    if (pending.current || !profile || !choice || stale || disabled) return;
    pending.current = true;
    setIsSaving(true);
    try {
      const result = await updateProfileVisibility(choice.to, {
        accountId: profile.id,
        visibility: choice.from,
      });
      if (result.error) {
        setProblem(
          result.error.visibility?.[0] ||
            result.error.server?.[0] ||
            "Couldn’t save your profile visibility.",
        );
        return;
      }
      setSaved(result.visibility);
      setChoice(null);
      setMessage("Profile visibility saved");
    } catch {
      setProblem(
        "Visibility couldn’t be confirmed. Reload to check before trying again.",
      );
    } finally {
      pending.current = false;
      setIsSaving(false);
    }
  }

  return (
    <SettingsSection
      title="Profile visibility"
      description={
        <span id="profile-visibility-label">
          Who can open your profile page?
        </span>
      }
      footerHint={
        <span role="status">
          {problem
            ? ""
            : isSaving
              ? "Saving visibility…"
              : stale
                ? "Visibility changed elsewhere. Discard to see the current setting."
                : choice
                  ? "Unsaved visibility change"
                  : message}
        </span>
      }
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {choice && !problem && (
            <Button
              type="button"
              variant="outline"
              disabled={isSaving}
              onClick={() => setChoice(null)}
            >
              Discard
            </Button>
          )}
          <Button
            type="button"
            disabled={disabled || stale || !choice}
            onClick={save}
          >
            Save visibility
          </Button>
        </div>
      }
    >
      {isDataLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <RadioGroup
          id="profile-visibility"
          value={choice?.to ?? saved ?? "private"}
          aria-labelledby="profile-visibility-label"
          aria-describedby="profile-visibility-note"
          aria-busy={isSaving}
          disabled={disabled || stale}
          onValueChange={choose}
          className="gap-1"
        >
          {audiences.map(({ value, label, detail }) => (
            <label
              key={value}
              className="flex min-h-12 cursor-pointer items-start gap-3 rounded-md px-2 py-2 hover:bg-muted/60 has-data-disabled:cursor-default"
            >
              <RadioGroupItem
                value={value}
                className="mt-0.5"
                aria-labelledby={"audience-" + value}
                aria-describedby={"help-" + value}
              />
              <span className="grid min-w-0 gap-1 text-sm">
                <span id={"audience-" + value} className="font-medium">
                  {label}
                </span>
                <span id={"help-" + value} className="text-muted-foreground">
                  {detail}
                </span>
              </span>
            </label>
          ))}
        </RadioGroup>
      )}
      <p id="profile-visibility-note" className="text-muted-foreground text-sm">
        This setting controls your profile page. It doesn’t remove you from
        project rosters or organization directories.
      </p>
      {problem && (
        <p role="alert" className="text-destructive text-sm">
          {problem}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => window.location.reload()}
          >
            Reload profile
          </button>
        </p>
      )}
    </SettingsSection>
  );
}
