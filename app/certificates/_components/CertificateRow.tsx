"use client";

import { formatCertificateDate } from "@/lib/certificates/project-dates";
import { Trash2 } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

import { recordLabels, type CertificateWithHours } from "./certificate-hours";
import { formatHoursDuration } from "@/lib/format/hours";

/**
 * One line of the hours record. The title link covers the whole row; the
 * delete control for self-reported hours sits above it.
 */
export function CertificateRow({
  cert,
  reserveActionSlot,
  isDeleting,
  onDelete,
}: {
  cert: CertificateWithHours;
  reserveActionSlot: boolean;
  isDeleting: boolean;
  onDelete: () => void;
}) {
  const deletable = cert.kind === "personal" && cert.is_certified === false;
  const issued = formatCertificateDate(
    cert.issued_at,
    cert.projects.project_timezone || cert.event_timezone,
    "display",
  );
  const meta = [
    cert.organization_name || cert.creator_name,
    cert.project_location,
  ].filter(Boolean);

  return (
    <li className="hover:bg-muted has-[a:focus-visible]:bg-muted relative flex items-center gap-3 px-4 py-3 transition-colors">
      <div className="grid min-w-0 flex-1 grid-cols-1 gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            href={`/certificates/${cert.id}`}
            prefetch={false}
            className="min-w-0 font-medium wrap-anywhere underline-offset-4 outline-none after:absolute after:inset-0 focus-visible:underline"
          >
            {cert.project_title}
          </Link>
          <Badge variant={cert.kind === "certified" ? "success" : "outline"}>
            {recordLabels[cert.kind]}
          </Badge>
        </div>
        <p className="text-muted-foreground text-sm wrap-anywhere">
          {[cert.dateLabel, ...meta].join(" · ")}
        </p>
        {issued !== cert.dateLabel ? (
          <p className="text-muted-foreground text-xs">Issued {issued}</p>
        ) : null}
      </div>
      <span className="shrink-0 text-right font-medium tabular-nums">
        {formatHoursDuration(cert.minutes / 60)}
      </span>
      {deletable ? (
        <Button
          variant="destructive-ghost"
          size="icon"
          className="relative"
          onClick={onDelete}
          disabled={isDeleting}
          title="Delete self-reported hours"
          aria-label={`Delete self-reported hours for ${cert.project_title}`}
        >
          {isDeleting ? (
            <Spinner aria-hidden="true" />
          ) : (
            <Trash2 aria-hidden="true" />
          )}
        </Button>
      ) : reserveActionSlot ? (
        <span className="size-9 shrink-0" aria-hidden="true" />
      ) : null}
    </li>
  );
}
