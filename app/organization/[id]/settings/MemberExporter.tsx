"use client";
import { safeConsole } from "@/lib/safe-console";

import { useState } from "react";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { Button } from "@/components/ui/button";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { exportOrganizationMembers } from "../admin/server/members";

interface MemberExporterProps {
  organizationId: string;
}

export default function MemberExporter({
  organizationId,
}: MemberExporterProps) {
  const [isExporting, setIsExporting] = useState(false);

  const exportMembers = async () => {
    setIsExporting(true);
    try {
      const result = await exportOrganizationMembers(organizationId);
      if (!result.csv) {
        toast.error(result.error ?? "Could not export the member list.");
        return;
      }

      const blob = new Blob([result.csv], { type: "text/csv;charset=utf-8" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      try {
        a.href = url;
        a.download = `organization-members-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
      } finally {
        a.remove();
        window.URL.revokeObjectURL(url);
      }
      toast.success("Member list download started");
    } catch (error) {
      safeConsole.error("Error exporting members:", error);
      toast.error("Failed to export member data");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <SettingsSection
      title="Export members"
      description="Download your member list as a CSV for record-keeping or offline management."
      footerHint="Includes name, username, email, role and join date."
      footer={
        <Button
          variant="outline"
          onClick={exportMembers}
          disabled={isExporting}
        >
          {isExporting ? (
            <>
              <Loader2 className="animate-spin" />
              Exporting...
            </>
          ) : (
            <>
              <Download />
              Export CSV
            </>
          )}
        </Button>
      }
    />
  );
}
