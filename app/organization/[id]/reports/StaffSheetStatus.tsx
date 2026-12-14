"use client";

import { useState, useEffect } from "react";
import { ReportsSheetsStatus } from "./ReportsSheetsStatus";
import { getSheetSyncStatus, type SheetSyncStatus } from "./sheets-actions";

export function StaffSheetStatus({
  organizationId,
  autoSyncWorkerEnabled,
}: {
  organizationId: string;
  autoSyncWorkerEnabled: boolean;
}) {
  const [status, setStatus] = useState<SheetSyncStatus | null>(null);
  useEffect(() => {
    let current = true;
    getSheetSyncStatus(organizationId)
      .then((result) => {
        if (current) setStatus(result);
      })
      .catch(() => {
        if (current)
          setStatus({
            connected: false,
            error: "Could not load this connection.",
          });
      });
    return () => {
      current = false;
    };
  }, [organizationId]);
  return (
    <ReportsSheetsStatus
      organizationId={organizationId}
      sheetStatus={status}
      isAdmin={false}
      autoSyncWorkerEnabled={autoSyncWorkerEnabled}
      settingsHref=""
      syncing={false}
      onChanged={() => {}}
      onSyncNow={() => {}}
    />
  );
}
