"use client";
import { safeConsole } from "@/lib/safe-console";

import {
  selectHistory,
  historyFilename,
} from "@/lib/certificates/history-selection";
import { certificateHours } from "@/lib/projects/certificate-duration";
import { formatHoursDuration } from "@/lib/format/hours";
import { HoursFilters, useHoursFilters } from "./HoursFilters";
import { certificateExportType } from "@/lib/certificates/csv";
import {
  certificateToDashboardExport,
  downloadCertificates,
  type CertificateRecord,
} from "@/lib/certificates/dashboard-export";

import React, { useState, useMemo } from "react";
import { DownloadIcon, useAnimatedIcon } from "@/components/icons/animated";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { formatDateRangeLabel } from "@/components/ui/date-range-picker";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";

interface ExportSectionProps {
  userEmail: string;
  certificatesData?: CertificateRecord[];
}

export function ExportSection({
  userEmail,
  certificatesData = [],
}: ExportSectionProps) {
  const [filters, setFilters] = useHoursFilters();
  const {
    range: dateRange,
    includeVerified = true,
    includeUnverified = true,
  } = filters;
  const [previewLimit, setPreviewLimit] = useState(25);
  const [isExporting, setIsExporting] = useState(false);
  const exportIcon = useAnimatedIcon();

  // Build expensive date and time strings only for visible rows until download.
  const selected = useMemo(
    () => selectHistory(certificatesData, filters),
    [certificatesData, filters],
  );
  const actualVerifiedCount = selected.reduce(
    (count, row) =>
      count + Number(certificateExportType(row.type) === "platform"),
    0,
  );
  const actualUnverifiedCount = selected.length - actualVerifiedCount;
  const hasUnrecognized = selected.some((row) => row.isUnrecognized);
  const filteredData = useMemo(
    () =>
      selected.filter((row) =>
        certificateExportType(row.type) === "platform"
          ? includeVerified
          : includeUnverified,
      ),
    [selected, includeVerified, includeUnverified],
  );
  const preview = useMemo(
    () =>
      filteredData
        .slice(0, previewLimit)
        .map((cert) => certificateToDashboardExport(cert, userEmail)),
    [filteredData, previewLimit, userEmail],
  );
  const selectedHours = filteredData.reduce(
    (sum, row) => sum + certificateHours(row, () => Number(row.hours || 0)),
    0,
  );

  const handleExport = async () => {
    if (filteredData.length === 0) {
      toast.error("No data found for the selected criteria");
      return;
    }

    setIsExporting(true);

    try {
      downloadCertificates(filteredData, userEmail, historyFilename(filters));
      toast.success(`Prepared ${filteredData.length} entries for download`);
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
        title="Find hours"
        description="Choose the service records to include in your CSV."
      >
        <HoursFilters
          state={filters}
          onChange={(next) => {
            setFilters(next);
            setPreviewLimit(25);
          }}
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
              setFilters({ ...filters, includeVerified: !!checked });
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
              setFilters({ ...filters, includeUnverified: !!checked });
              setPreviewLimit(25);
            }}
          />
          <Label htmlFor="unverified" className="flex items-center gap-2">
            {hasUnrecognized ? "Unverified hours" : "Self-reported hours"}
            <Badge variant="secondary">{actualUnverifiedCount}</Badge>
          </Label>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Export preview"
        description={
          <>
            Showing {Math.min(previewLimit, filteredData.length)} of{" "}
            {filteredData.length} selected entries ·{" "}
            {formatHoursDuration(selectedHours)}
            {dateRange?.from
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
                {preview.map((item, index) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono text-xs">
                      {item.id}
                    </TableCell>
                    <TableCell>{item.projectTitle}</TableCell>
                    <TableCell>{item.organizationName}</TableCell>
                    <TableCell>{item.date}</TableCell>
                    <TableCell>
                      {formatHoursDuration(Number(item.duration))}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={item.isVerified ? "secondary" : "outline"}
                      >
                        {filteredData[index].isUnrecognized
                          ? "Unverified"
                          : item.isVerified
                            ? "Verified"
                            : "Self-reported"}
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
