"use client";

import { useState } from "react";

import { SettingsSection } from "@/components/layout/SettingsSection";

import BulkImportDialog from "./BulkImportDialog";
import PendingInvitations from "./PendingInvitations";

interface BulkImportSectionProps {
  organizationId: string;
}

export default function BulkImportSection({
  organizationId,
}: BulkImportSectionProps) {
  const [refreshKey, setRefreshKey] = useState(0);

  const handleImportSuccess = () => {
    // Trigger refresh of pending invitations
    setRefreshKey((prev) => prev + 1);
  };

  return (
    <>
      <SettingsSection
        title="Invite members and staff"
        description="Review a spreadsheet or pasted list before sending invitations."
        footerHint="Existing members and pending invitations are skipped."
        footer={
          <BulkImportDialog
            organizationId={organizationId}
            onSuccess={handleImportSuccess}
          />
        }
      />

      <SettingsSection
        title="Invitation history"
        description="Check invitation status and review email delivery before resending."
      >
        <PendingInvitations
          organizationId={organizationId}
          refreshKey={refreshKey}
        />
      </SettingsSection>
    </>
  );
}
