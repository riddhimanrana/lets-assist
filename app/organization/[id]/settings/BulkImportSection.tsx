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
        title="Email invitations"
        description="Invite a student, a group of members or your staff. Each person receives a private link for their email address."
        footerHint="Paste email addresses or upload a CSV or Excel file."
        footer={
          <BulkImportDialog
            organizationId={organizationId}
            onSuccess={handleImportSuccess}
          />
        }
      />

      <SettingsSection
        title="Invitation history"
        description="Pending means the person has not joined yet. Email sent means the provider accepted the message. Inbox delivery can't be confirmed here."
      >
        <PendingInvitations
          organizationId={organizationId}
          key={`${organizationId}:${refreshKey}`}
        />
      </SettingsSection>
    </>
  );
}
