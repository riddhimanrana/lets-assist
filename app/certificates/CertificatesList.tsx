"use client";

import { useMemo, useRef, useState } from "react";
import { useHydrated } from "@/hooks/useHydrated";
import { useRouter } from "next/navigation";
import { Award, Download, Plus, Printer } from "lucide-react";
import { toast } from "sonner";
import { AddVolunteerHoursModal } from "@/app/dashboard/_components/AddVolunteerHoursModal";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatStrip } from "@/components/layout/SettingsSection";
import { CompassIcon } from "@/components/icons/animated";
import { AnimatedLinkButton } from "@/components/projects/AnimatedLinkButton";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { downloadCertificates } from "@/lib/certificates/dashboard-export";
import { formatHoursDuration } from "@/lib/format/hours";
import {
  certificatePreview,
  serviceTotals,
  initialFilters,
  matchingCertificates,
  rangeError,
  type CertificatesListProps,
  type CertificateWithHours,
  type Filters,
  type SortKey,
} from "./_components/certificate-hours";
import { CertificatePrint } from "./_components/CertificatePrint";
import { CertificateRow } from "./_components/CertificateRow";
import { CertificatesToolbar } from "./_components/CertificatesToolbar";

const PAGE_SIZE = 25;
export function CertificatesList({
  certificates,
  user,
}: CertificatesListProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [sortBy, setSortBy] = useState<SortKey>("date");
  const [direction, setDirection] = useState<"asc" | "desc">("desc");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [removed, setRemoved] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<CertificateWithHours | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);

  const records = useMemo(() => {
    const deleted = new Set(removed);
    return certificates
      .filter((row) => !deleted.has(row.id))
      .map(certificatePreview);
  }, [certificates, removed]);
  const selected = useMemo(
    () => matchingCertificates(records, filters, sortBy, direction),
    [records, filters, sortBy, direction],
  );
  const {
    total: minutes,
    certified,
    participation,
    personal,
    unknown,
  } = serviceTotals(selected);
  const reserveActionSlot = selected.some(
    (row) => row.kind === "personal" && row.is_certified === false,
  );
  const filtered =
    !!filters.search.trim() ||
    filters.period !== "all" ||
    filters.kind !== "all";
  const dateProblem = rangeError(filters);
  const chooseFilters = (next: Filters) => {
    setFilters(next);
    setLimit(PAGE_SIZE);
  };
  const clear = () => chooseFilters(initialFilters);
  const sort = (key: SortKey) => {
    setSortBy(key);
    setDirection(key === "name" ? "asc" : "desc");
    setLimit(PAGE_SIZE);
  };

  const download = () => {
    if (!selected.length) return;
    try {
      const date = new Date().toISOString().slice(0, 10);
      downloadCertificates(
        selected,
        user.email,
        `volunteer-hours-${filtered ? "filtered-" : ""}${date}.csv`,
      );
      toast.success(
        `Prepared ${selected.length} ${selected.length === 1 ? "record" : "records"} for download`,
      );
    } catch {
      toast.error("Your CSV couldn't be prepared. Please try again.");
    }
  };

  const remove = async () => {
    if (
      !confirm ||
      confirm.type !== "self-reported" ||
      confirm.is_certified !== false ||
      busy.current
    )
      return;
    busy.current = true;
    setDeleting(true);
    setProblem(null);
    try {
      const res = await fetch(
        `/api/self-reported-hours/${encodeURIComponent(confirm.id)}`,
        { method: "DELETE" },
      );
      const receipt = await res.json().catch(() => null);
      if (!res.ok || receipt?.success !== true) {
        setProblem(
          res.status === 404
            ? "This record is no longer available to delete. Refresh to see the latest hours."
            : "We couldn't confirm deletion. Refresh to check your hours before trying again.",
        );
        return;
      }
      const id = confirm.id;
      setRemoved((current) => [...current, id]);
      setConfirm(null);
      toast.success("Self-reported hours deleted");
      router.refresh();
    } catch {
      setProblem(
        "We couldn't confirm deletion. Refresh to check your hours before trying again.",
      );
    } finally {
      busy.current = false;
      setDeleting(false);
    }
  };

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <PageHeader
        title="Certificates"
        description="Find volunteer hours by service date, print a record or download a CSV."
        actions={
          <AddVolunteerHoursModal
            onAdd={() => {
              clear();
              sort("issued");
            }}
            trigger={
              <Button disabled={!hydrated} aria-label="Add self-reported hours">
                <Plus data-icon="inline-start" aria-hidden="true" />
                Add hours
              </Button>
            }
          />
        }
      />
      {!records.length ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Award aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No certificates yet</EmptyTitle>
            <EmptyDescription>
              Hours appear here once organizers finalize them. You can also add
              service you completed elsewhere.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <AnimatedLinkButton href="/home" icon={CompassIcon}>
              Find opportunities
            </AnimatedLinkButton>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <CertificatesToolbar
            hydrated={hydrated}
            hasUnverified={records.some((row) => row.kind === "unknown")}
            filters={filters}
            onChange={chooseFilters}
            sortBy={sortBy}
            direction={direction}
            onSortChange={sort}
            onReverse={() => {
              setLimit(PAGE_SIZE);
              setDirection((value) => (value === "asc" ? "desc" : "asc"));
            }}
            problem={dateProblem}
          />
          <div className="grid min-w-0 grid-cols-1 gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span role="status" className="text-muted-foreground text-sm">
                  {dateProblem
                    ? "Choose valid dates"
                    : `${selected.length} of ${records.length} ${records.length === 1 ? "record" : "records"}`}
                </span>
                {filtered ? (
                  <Button variant="ghost" size="sm" onClick={clear}>
                    Clear filters
                  </Button>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => window.print()}
                  disabled={!hydrated || !selected.length || deleting}
                >
                  <Printer data-icon="inline-start" aria-hidden="true" />
                  Print
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={download}
                  disabled={!hydrated || !selected.length || deleting}
                >
                  <Download data-icon="inline-start" aria-hidden="true" />
                  Export CSV
                </Button>
              </div>
            </div>
            {selected.length ? (
              <>
                <StatStrip
                  items={[
                    {
                      label: "Total hours",
                      value: formatHoursDuration(minutes / 60),
                    },
                    {
                      label: "Certified",
                      value: formatHoursDuration(certified / 60),
                    },
                    {
                      label: "Participation",
                      value: formatHoursDuration(participation / 60),
                    },
                    {
                      label: "Self-reported",
                      value: formatHoursDuration(personal / 60),
                    },
                    ...(unknown
                      ? [
                          {
                            label: "Unverified",
                            value: formatHoursDuration(unknown / 60),
                          },
                        ]
                      : []),
                  ]}
                />
                <Card className="min-w-0 py-0">
                  <ul
                    className="min-w-0 divide-y"
                    aria-label="Volunteer service records"
                  >
                    {selected.slice(0, limit).map((row) => (
                      <CertificateRow
                        key={row.id}
                        cert={row}
                        reserveActionSlot={reserveActionSlot}
                        isDeleting={deleting && confirm?.id === row.id}
                        onDelete={() => {
                          setProblem(null);
                          setConfirm(row);
                        }}
                      />
                    ))}
                  </ul>
                </Card>
                {limit < selected.length ? (
                  <Button
                    variant="outline"
                    disabled={!hydrated}
                    onClick={() => setLimit((n) => n + PAGE_SIZE)}
                  >
                    Show {Math.min(PAGE_SIZE, selected.length - limit)} more
                  </Button>
                ) : null}
                <p className="text-muted-foreground text-sm">
                  Dates follow each project’s local time. Print and CSV include
                  every matching record. Self-reported hours are entered by you.
                </p>
                <CertificatePrint
                  records={selected}
                  user={user}
                  minutes={minutes}
                />
              </>
            ) : dateProblem ? null : (
              <Empty className="border">
                <EmptyHeader>
                  <EmptyTitle>No matching records</EmptyTitle>
                  <EmptyDescription>
                    Try another project name or widen the service dates.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </div>
        </>
      )}
      <AlertDialog
        open={!!confirm}
        onOpenChange={(open) => {
          if (!open && !busy.current) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete self-reported hours?</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              This permanently removes “{confirm?.project_title}”
              {confirm
                ? ` (${formatHoursDuration(confirm.minutes / 60)} on ${confirm.dateLabel})`
                : ""}{" "}
              from your service record.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {problem ? (
            <p role="alert" className="text-destructive text-sm">
              {problem}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            {problem ? (
              <Button
                onClick={() => {
                  setConfirm(null);
                  router.refresh();
                }}
              >
                Refresh records
              </Button>
            ) : (
              <AlertDialogAction
                variant="destructive"
                disabled={deleting}
                onClick={(event) => {
                  event.preventDefault();
                  void remove();
                }}
              >
                {deleting ? "Deleting…" : "Delete"}
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
