"use client";

import { useId, useState } from "react";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { Button } from "@/components/ui/button";
import { JoinCodePanel } from "../JoinCodePanel";

export default function JoinCodeAdminDisplay({
  organizationId,
  organizationName,
}: {
  organizationId: string;
  organizationName: string;
}) {
  const [expandedFor, setExpandedFor] = useState<string>();
  const visible = expandedFor === organizationId;
  const panelId = useId();
  return (
    <SettingsSection
      title="Join code"
      description="Anyone with the code, link or QR card can join as a member. Share it only with your group."
      footerHint="For individual invites and staff access, use the options below."
    >
      <Button
        variant="outline"
        type="button"
        aria-expanded={visible}
        aria-controls={panelId}
        onClick={() => setExpandedFor(visible ? undefined : organizationId)}
      >
        {visible ? "Hide join code" : "Show join code and QR card"}
      </Button>
      <div id={panelId} hidden={!visible}>
        {visible && (
          <JoinCodePanel
            key={organizationId}
            organizationId={organizationId}
            organizationName={organizationName}
          />
        )}
      </div>
    </SettingsSection>
  );
}
