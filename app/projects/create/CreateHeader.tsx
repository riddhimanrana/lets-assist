"use client";

import { SparklesIcon, useAnimatedIcon } from "@/components/icons/animated";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";

import type { ReactNode } from "react";
import DraftsSidebar from "./DraftsSidebar";
import type { RecentDrafts } from "../drafts/library";

export function CreateHeader({
  drafts,
  templates,
  showAIButton,
  isAIAssistantOpen,
  onToggleAIAssistant,
  onSaveDraft,
  isSavingDraft,
  saveDraftDisabled,
  saveDraftBlockedReason,
}: {
  drafts: RecentDrafts;
  templates?: ReactNode;
  showAIButton: boolean;
  isAIAssistantOpen: boolean;
  onToggleAIAssistant: () => void;
  onSaveDraft: () => void;
  isSavingDraft: boolean;
  saveDraftDisabled: boolean;
  saveDraftBlockedReason?: string;
}) {
  const aiIcon = useAnimatedIcon();

  return (
    <PageHeader
      title={
        // The shared header truncates its title; this one is long enough to
        // need a second line on a phone.
        <span className="block whitespace-normal">
          Create a volunteering project
        </span>
      }
      actions={
        <>
          {templates}
          {showAIButton && (
            <Button
              variant="outline"
              aria-expanded={isAIAssistantOpen}
              onClick={onToggleAIAssistant}
              {...aiIcon.triggerProps}
            >
              <SparklesIcon
                ref={aiIcon.ref}
                size={16}
                data-icon="inline-start"
                aria-hidden="true"
              />
              AI auto-fill
            </Button>
          )}
          <DraftsSidebar
            initialDrafts={drafts}
            onSaveDraft={onSaveDraft}
            isSavingDraft={isSavingDraft}
            saveDraftDisabled={saveDraftDisabled}
            saveDraftBlockedReason={saveDraftBlockedReason}
          />
        </>
      }
    />
  );
}
