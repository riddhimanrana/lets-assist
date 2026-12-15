"use client";
import { safeConsole } from "@/lib/safe-console";

import { serializeCsv } from "@/lib/certificates/csv";
import {
  certificateToDashboardExport,
  type CertificateRecord,
} from "@/lib/certificates/dashboard-export";

import React, { useState, useMemo } from "react";
import { DownloadIcon, useAnimatedIcon } from "@/components/icons/animated";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DateRangePicker,
  formatDateRangeLabel,
} from "@/components/ui/date-range-picker";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DateRange } from "@daypicker/react";
import { format } from "date-fns";
import { toast } from "sonner";

interface ExportSectionProps {
  userEmail: string;
  certificatesData?: CertificateRecord[];
}

export function ExportSection({
  userEmail,
  certificatesData = [],
}: ExportSectionProps) {
  const [dateRange, setDateRange] = useState<DateRange | undefined>(undefined);

  const [includeVerified, setIncludeVerified] = useState(true);
  const [includeUnverified, setIncludeUnverified] = useState(true);
  const [previewLimit, setPreviewLimit] = useState(25);
  const [isExporting, setIsExporting] = useState(false);
  const exportIcon = useAnimatedIcon();

  // Convert all certificates data to export format
  const allExportData = useMemo(() => {
    return certificatesData.map((cert) =>
      certificateToDashboardExport(cert, userEmail),
    );
  }, [certificatesData, userEmail]);

  const actualVerifiedCount = useMemo(
    () => allExportData.reduce((n, row) => n + Number(row.isVerified), 0),
    [allExportData],
  );
  const actualUnverifiedCount = allExportData.length - actualVerifiedCount;

  const filteredData = useMemo(() => {
    // Use the same project-local calendar label as the exported CSV.
    const from = dateRange?.from && format(dateRange.from, "yyyy-MM-dd");
    const to = dateRange?.to && format(dateRange.to, "yyyy-MM-dd");
    return allExportData.filter(
      (item) =>
        (item.isVerified ? includeVerified : includeUnverified) &&
        (!from || !to || (item.date >= from && item.date <= to)),
    );
  }, [allExportData, dateRange, includeVerified, includeUnverified]);

  const handleExport = async () => {
    if (filteredData.length === 0) {
      toast.error("No data found for the selected criteria");
      return;
    }

    setIsExporting(true);

    try {
      // Build CSV with columns that match the verification modal expectations
      const headers = [
        "Certificate ID",
        "Project Title",
        "Organization Name",
        "Project Organizer Name",
        "Certification Status",
        "Certificate Type",
        "Event Start Date",
        "Event End Date",
        "Duration",
        "Location",
        "Check In Method",
        "Volunteer Name",
        "Volunteer Email",
        "Issued Date",
      ];

      const rows = filteredData.map((item) => [
        item.id, // Certificate ID
        item.projectTitle, // Project Title
        item.organizationName, // Organization Name
        item.supervisorContact, // Project Organizer Name
        item.certificationStatus, // Certification Status
        item.type, // Certificate Type
        item.date + " " + item.startTime, // Event Start Date with time
        item.endDate + " " + item.endTime, // Event End Date with time
        item.duration, // Duration
        item.location, // Location
        item.checkInMethod, // Check In Method
        item.volunteerName, // Volunteer Name
        item.volunteerEmail, // Volunteer Email
        item.issuedDate, // Issued Date
      ]);

      // Generate CSV. The serializer escapes quotes, so names with commas,
      // quotes, or line breaks read back exactly in the verification modal.
      const csvContent = serializeCsv([headers, ...rows]);

      // Download file
      const blob = new Blob([csvContent], { type: "text/csv" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;

      // Generate filename based on date range or default to "all-time"
      let filename;
      if (dateRange?.from && dateRange?.to) {
        const fromDate = format(dateRange.from, "yyyy-MM-dd");
        const toDate = format(dateRange.to, "yyyy-MM-dd");
        filename = `volunteer-hours-${fromDate}-to-${toDate}.csv`;
      } else {
        const currentDate = format(new Date(), "yyyy-MM-dd");
        filename = `volunteer-hours-all-time-${currentDate}.csv`;
      }
      link.download = filename;

      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      toast.success(`Successfully exported ${filteredData.length} entries`);
    } catch (error) {
      safeConsole.error("Export failed:", error);
      toast.error("Export failed. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="grid gap-6">
      <SettingsSection
        title="Date range"
        description="Select a time period for your export, or leave blank for all-time data"
      >
        <DateRangePicker
          value={dateRange}
          onChange={(value) => {
            setDateRange(value);
            setPreviewLimit(25);
          }}
          className="w-full"
          showQuickSelect={true}
        />
      </SettingsSection>

      <SettingsSection
        title="Data types"
        description="Choose which types of volunteer hours to include"
      >
        <div className="flex items-center gap-2">
          <Checkbox
            id="verified"
            checked={includeVerified}
            onCheckedChange={(checked) => {
              setIncludeVerified(!!checked);
              setPreviewLimit(25);
            }}
          />
          <Label htmlFor="verified" className="flex items-center gap-2">
            Verified hours
            <Badge variant="secondary">{actualVerifiedCount}</Badge>
          </Label>
        </div>

        <div className="flex items-center gap-2">
          <Checkbox
            id="unverified"
            checked={includeUnverified}
            onCheckedChange={(checked) => {
              setIncludeUnverified(!!checked);
              setPreviewLimit(25);
            }}
          />
          <Label htmlFor="unverified" className="flex items-center gap-2">
            Self-reported hours
            <Badge variant="secondary">{actualUnverifiedCount}</Badge>
          </Label>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Export preview"
        description={
          <>
            Showing {Math.min(previewLimit, filteredData.length)} of{" "}
            {filteredData.length} selected entries
            {dateRange?.from && dateRange.to
              ? " · " + formatDateRangeLabel(dateRange)
              : " · All time"}
          </>
        }
        footerHint={`${filteredData.length} entries selected for CSV export`}
        footer={
          <Button
            onClick={handleExport}
            disabled={isExporting || filteredData.length === 0}
            {...exportIcon.triggerProps}
          >
            <DownloadIcon
              ref={exportIcon.ref}
              size={16}
              data-icon="inline-start"
              aria-hidden="true"
            />
            {isExporting ? "Exporting..." : "Export CSV"}
          </Button>
        }
      >
        {filteredData.length > 0 ? (
          <div className="max-h-96 overflow-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Certificate ID</TableHead>
                  <TableHead>Project</TableHead>
                  <TableHead>Organization</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Type</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredData.slice(0, previewLimit).map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono text-xs">
                      {item.id}
                    </TableCell>
                    <TableCell>{item.projectTitle}</TableCell>
                    <TableCell>{item.organizationName}</TableCell>
                    <TableCell>{item.date}</TableCell>
                    <TableCell>{item.duration}h</TableCell>
                    <TableCell>
                      <Badge
                        variant={item.isVerified ? "secondary" : "outline"}
                      >
                        {item.isVerified ? "Verified" : "Self-reported"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {filteredData.length > previewLimit && (
              <Button
                variant="outline"
                className="m-2"
                onClick={() => setPreviewLimit((n) => n + 25)}
              >
                Show {Math.min(25, filteredData.length - previewLimit)} more
              </Button>
            )}
          </div>
        ) : (
          <p className="text-muted-foreground py-8 text-center">
            No data found for the selected date range and filters
          </p>
        )}
      </SettingsSection>
    </div>
  );
}
