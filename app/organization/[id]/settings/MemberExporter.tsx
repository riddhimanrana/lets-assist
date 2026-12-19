"use client";
import { useRef, useState } from "react";
import { Download } from "lucide-react";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useHydrated } from "@/hooks/useHydrated";
import { exportOrganizationMembers } from "../admin/server/members";

export default function MemberExporter({
  organizationId,
}: {
  organizationId: string;
}) {
  const [includeInactive, setIncludeInactive] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<{
    message: string;
    error: boolean;
  } | null>(null);
  const busy = useRef(false);
  const hydrated = useHydrated();

  async function download() {
    if (busy.current) return;
    busy.current = true;
    setExporting(true);
    setNotice(null);
    try {
      const result = await exportOrganizationMembers(
        organizationId,
        includeInactive,
      );
      if (!result.csv) {
        setNotice({
          error: true,
          message: result.error || "Couldn’t prepare this list.",
        });
        return;
      }
      const blob = new Blob([result.csv], { type: "text/csv;charset=utf-8" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      try {
        link.download =
          "organization-members-" +
          new Date().toISOString().slice(0, 10) +
          ".csv";
        document.body.appendChild(link);
        link.click();
        setNotice({
          error: false,
          message:
            "Download started for " +
            result.count +
            (result.count === 1 ? " member." : " members."),
        });
      } finally {
        link.remove();
        URL.revokeObjectURL(link.href);
      }
    } catch {
      setNotice({
        error: true,
        message: "Couldn’t start the download. Please try again.",
      });
    } finally {
      busy.current = false;
      setExporting(false);
    }
  }
  return (
    <SettingsSection
      title="Export members"
      description="Download the active members visible in your directory, including role, status, join date and available contact details."
      footerHint="The CSV may include personal information. Share it only with authorized people."
      footer={
        <Button
          variant="outline"
          onClick={download}
          disabled={!hydrated || exporting}
        >
          {exporting ? <Spinner /> : <Download aria-hidden="true" />}
          {exporting ? "Preparing CSV…" : "Export CSV"}
        </Button>
      }
    >
      <div className="flex items-center gap-2">
        <Switch
          id="export-inactive"
          checked={includeInactive}
          disabled={exporting}
          onCheckedChange={(value) => {
            setIncludeInactive(value);
            setNotice(null);
          }}
        />
        <Label htmlFor="export-inactive">Include inactive members</Label>
      </div>
      {notice && (
        <p
          className={
            notice.error
              ? "text-destructive text-sm"
              : "text-muted-foreground text-sm"
          }
          role={notice.error ? "alert" : "status"}
        >
          {notice.message}
        </p>
      )}
    </SettingsSection>
  );
}
