"use client";

import { selectHistory } from "@/lib/certificates/history-selection";
import { HoursFilters, useHoursFilters } from "./HoursFilters";
import { certificateHours } from "@/lib/projects/certificate-duration";

import React, { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Award,
  Calendar,
  Clock,
  FileCheck,
  Loader2,
  TicketCheck,
  Trash2,
} from "lucide-react";
import {
  certificateTimezone,
  formatCertificateDate,
} from "@/lib/certificates/project-dates";
import Link from "next/link";
import { TimezoneBadge } from "@/components/shared/TimezoneBadge";
import { formatHoursDuration } from "@/lib/format/hours";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface Certificate {
  id: string;
  project_title: string;
  creator_name: string | null;
  is_certified: boolean;
  canDelete?: boolean;
  isUnrecognized?: boolean;
  type?: "platform" | "self-reported"; // Optional for backward compatibility
  event_start: string;
  event_end: string;
  event_timezone?: string | null;
  credited_minutes?: number | null;
  volunteer_email: string | null;
  organization_name: string | null;
  project_id: string | null;
  issued_at: string;
  volunteer_name: string | null;
  project_location: string | null;
  projects?: {
    project_timezone?: string;
  };
}

interface AllHoursSectionProps {
  certificates: Certificate[];
}

// Client-side utility functions
function calculateDecimalHours(
  startTimeISO: string,
  endTimeISO: string,
): number {
  const start = new Date(startTimeISO);
  const end = new Date(endTimeISO);
  const diffMs = end.getTime() - start.getTime();
  return diffMs / (1000 * 60 * 60); // Convert milliseconds to hours
}

function CertificateItem({
  cert,
  deletingId,
  onDelete,
}: {
  cert: Certificate;
  deletingId: string | null;
  onDelete: (cert: Certificate) => void;
}) {
  const isSelfReported = cert.type === "self-reported";
  const durationHours = certificateHours(cert, () =>
    calculateDecimalHours(cert.event_start, cert.event_end),
  );
  const formattedDuration = formatHoursDuration(durationHours);

  return (
    <div className="flex flex-col items-start justify-between gap-3 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 font-medium">{cert.project_title}</span>
          <Badge variant={isSelfReported ? "outline" : "secondary"}>
            {cert.isUnrecognized
              ? "Unverified"
              : isSelfReported
                ? "Self-reported"
                : "Platform"}
          </Badge>
          {!isSelfReported && cert.is_certified && (
            <Badge>
              <Award aria-hidden="true" /> Official org
            </Badge>
          )}
        </div>
        <p className="text-muted-foreground truncate text-sm">
          {cert.organization_name || cert.creator_name || "Unknown organizer"}
        </p>
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="flex items-center gap-1">
              <Calendar className="size-3" aria-hidden="true" />
              {formatCertificateDate(
                cert.event_start,
                cert.projects?.project_timezone || cert.event_timezone,
                "display",
              )}
            </span>
            <TimezoneBadge
              timezone={certificateTimezone(
                cert.projects?.project_timezone || cert.event_timezone,
              )}
              date={cert.event_start}
            />
          </div>
          {formattedDuration !== "0h" && (
            <span className="flex items-center gap-1">
              <Clock className="size-3" aria-hidden="true" />{" "}
              {formattedDuration}
            </span>
          )}
        </div>
      </div>
      <div className="flex w-full shrink-0 gap-2 sm:w-auto">
        <Link
          prefetch={false}
          href={`/certificates/${cert.id}`}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            buttonVariants({ variant: "outline" }),
            "flex-1 sm:flex-initial",
          )}
        >
          <TicketCheck data-icon="inline-start" aria-hidden="true" />
          <span className="hidden sm:inline">View</span>
          <span className="sm:hidden">Certificate</span>
        </Link>
        {isSelfReported &&
          !cert.isUnrecognized &&
          (cert.canDelete ?? cert.is_certified === false) && (
            <Button
              variant="destructive-ghost"
              size="icon"
              aria-label={`Delete ${cert.project_title}`}
              onClick={() => onDelete(cert)}
              disabled={deletingId !== null}
            >
              {deletingId === cert.id ? (
                <Loader2
                  className="motion-safe:animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Trash2 aria-hidden="true" />
              )}
            </Button>
          )}
      </div>
    </div>
  );
}
const PAGE_SIZE = 25;
function CertificateList({
  rows,
  deletingId,
  onDelete,
}: {
  rows: Certificate[];
  deletingId: string | null;
  onDelete: (cert: Certificate) => void;
}) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const entries = (
    <div className="divide-y *:first:pt-0 *:last:pb-0">
      {rows.slice(0, limit).map((cert) => (
        <CertificateItem
          key={cert.id}
          cert={cert}
          deletingId={deletingId}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
  if (rows.length <= 3) return entries;
  return (
    <ScrollArea className="h-96 pr-4">
      {entries}
      {rows.length > limit && (
        <Button
          variant="outline"
          className="mt-3 w-full"
          onClick={() => setLimit((n) => n + PAGE_SIZE)}
        >
          Show {Math.min(PAGE_SIZE, rows.length - limit)} more (
          {rows.length - limit} remaining)
        </Button>
      )}
    </ScrollArea>
  );
}

export function AllHoursSection({ certificates }: AllHoursSectionProps) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pending, setPending] = useState<Certificate | null>(null);
  const [filters, setFilters] = useHoursFilters();
  const results = useMemo(
    () => selectHistory(certificates, filters),
    [certificates, filters],
  );
  const narrowed = Boolean(filters.search.trim() || filters.range?.from);
  const verifiedCertificates = results.filter(
    (cert) => cert.type !== "self-reported",
  );
  const selfReportedCertificates = results.filter(
    (cert) => cert.type === "self-reported",
  );
  const hasUnrecognized = selfReportedCertificates.some(
    (cert) => cert.isUnrecognized,
  );
  const handleDeleteSelfReported = async (certificate: Certificate) => {
    if (
      deletingId ||
      refreshing ||
      certificate.type !== "self-reported" ||
      certificate.isUnrecognized ||
      certificate.is_certified ||
      certificate.canDelete === false
    )
      return;
    setDeletingId(certificate.id);
    try {
      const response = await fetch(
        `/api/self-reported-hours/${certificate.id}`,
        { method: "DELETE" },
      );
      const result = await response.json();
      if (!response.ok || result?.success !== true)
        throw new Error(result?.error || "Could not confirm the deletion.");
      startRefresh(() => router.refresh());
      toast.success("Self-reported hours deleted", {
        description: `${certificate.project_title} has been removed.`,
      });
    } catch (error) {
      toast.error("Failed to delete hours", {
        description:
          error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setDeletingId(null);
      setPending(null);
    }
  };

  return (
    <div className="grid min-w-0 gap-6">
      {certificates.length > 0 && (
        <HoursFilters state={filters} onChange={setFilters} />
      )}
      {narrowed && (
        <p role="status" className="text-muted-foreground text-sm">
          {results.length} of {certificates.length} records match
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Let&apos;s Assist platform hours</CardTitle>
          <CardDescription>
            Hours from Let&apos;s Assist platform projects and organizations
          </CardDescription>
          <CardAction>
            <Badge variant="secondary">{verifiedCertificates.length}</Badge>
          </CardAction>
        </CardHeader>
        <CardContent>
          {verifiedCertificates.length > 0 ? (
            <CertificateList
              key={
                "verified-" +
                filters.search +
                String(filters.range?.from) +
                String(filters.range?.to)
              }
              rows={verifiedCertificates}
              deletingId={deletingId}
              onDelete={setPending}
            />
          ) : (
            <Empty className="p-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FileCheck aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>
                  {narrowed
                    ? "No verified hours match"
                    : "No verified hours yet"}
                </EmptyTitle>
                <EmptyDescription>
                  {narrowed
                    ? "Try another project or service date."
                    : "Complete a volunteer project to earn verified hours."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            {hasUnrecognized ? "Unverified hours" : "Self-reported hours"}
          </CardTitle>
          <CardDescription>
            {hasUnrecognized
              ? "Self-reported hours and records whose source could not be verified."
              : "Volunteer hours you’ve added from activities outside Let’s Assist"}
          </CardDescription>
          <CardAction>
            <Badge variant="secondary">{selfReportedCertificates.length}</Badge>
          </CardAction>
        </CardHeader>
        <CardContent>
          {selfReportedCertificates.length > 0 ? (
            <CertificateList
              key={
                "self-" +
                filters.search +
                String(filters.range?.from) +
                String(filters.range?.to)
              }
              rows={selfReportedCertificates}
              deletingId={deletingId}
              onDelete={setPending}
            />
          ) : (
            <Empty className="p-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Clock aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>
                  {narrowed
                    ? "No self-reported hours match"
                    : "No self-reported hours yet"}
                </EmptyTitle>
                <EmptyDescription>
                  {narrowed
                    ? "Try another project or service date."
                    : "Add volunteer hours from activities outside Let's Assist."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </CardContent>
      </Card>
      <AlertDialog
        open={!!pending}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete self-reported hours?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete &quot;{pending?.project_title}&quot;
              and its associated certificate. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => pending && handleDeleteSelfReported(pending)}
              disabled={!!deletingId || refreshing}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
