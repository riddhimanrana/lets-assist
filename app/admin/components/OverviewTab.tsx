import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ChevronRight, Flag, Inbox } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatStrip } from "@/components/layout/SettingsSection";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { AdminQueueSnapshot } from "../server/queue-snapshot";
import { AdminPage } from "./AdminPage";
import { humanize, levelTone, deriveSeverity } from "./admin-status";

const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const flagsHref = "/admin/moderation?queue=flagged";
function reportsHref(status: string) {
  return status === "pending"
    ? "/admin/moderation"
    : `/admin/moderation?queue=${status}`;
}
function QueueCount({
  label,
  count,
  href,
  helper,
}: {
  label: string;
  count: number;
  href: string;
  helper: string;
}) {
  return {
    label: (
      <Link
        href={href}
        prefetch={false}
        className="hover:text-foreground -my-2 inline-flex min-h-10 items-center gap-1 underline-offset-4 hover:underline"
      >
        {label}
        <ChevronRight className="size-3 shrink-0" aria-hidden="true" />
      </Link>
    ),
    value: count.toLocaleString("en-US"),
    helper: count > 0 ? <Badge variant="warning">{helper}</Badge> : helper,
  };
}

function PreviewRow({
  href,
  title,
  date,
  priority,
  status,
}: {
  href: string;
  title: string;
  date: string | null;
  priority?: string | null;
  status: string;
}) {
  return (
    <li>
      <Link
        href={href}
        prefetch={false}
        className="hover:bg-muted/60 focus-visible:ring-ring flex min-w-0 items-center gap-3 rounded-md px-3 py-3 focus-visible:ring-2 focus-visible:outline-none"
      >
        <div className="grid min-w-0 flex-1 gap-1">
          <span className="line-clamp-2 text-sm font-medium wrap-anywhere">
            {title}
          </span>
          <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
            {status}
            {date && (
              <time dateTime={date}>
                {shortDate.format(new Date(date))} UTC
              </time>
            )}
          </span>
        </div>
        {priority && (
          <Badge variant={levelTone(priority)}>{humanize(priority)}</Badge>
        )}
        <ChevronRight
          className="text-muted-foreground size-4 shrink-0"
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

function QueueCard({
  title,
  href,
  action,
  description,
  children,
  empty,
  icon,
}: {
  title: string;
  href: string;
  action: string;
  description: ReactNode;
  children: ReactNode;
  empty: string;
  icon: ReactNode;
}) {
  return (
    <Card className="min-w-0 gap-3">
      <CardHeader>
        <CardTitle>
          <h2 className="flex items-center gap-2">
            {icon}
            {title}
          </h2>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        {children || (
          <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-7 text-center text-sm">
            {empty}
          </p>
        )}
        <Link
          href={href}
          prefetch={false}
          className={buttonVariants({
            variant: "outline",
            className: "mt-auto self-start",
          })}
        >
          {action}
          <ArrowRight aria-hidden="true" data-icon="inline-end" />
        </Link>
      </CardContent>
    </Card>
  );
}

export function OverviewTab({
  snapshot,
  afterHeader,
  refreshControl,
}: {
  snapshot: AdminQueueSnapshot;
  afterHeader?: ReactNode;
  refreshControl?: ReactNode;
}) {
  const {
    reports,
    moderation,
    reportPreview,
    flaggedContent,
    feedbackCount,
    trustedPendingCount,
  } = snapshot;
  const reportTarget = reportsHref(reportPreview[0]?.status ?? "pending");
  const firstQueue = reportPreview.length
    ? reportTarget
    : moderation.pendingFlags
      ? flagsHref
      : "/admin/moderation";
  return (
    <AdminPage>
      <PageHeader
        title="Admin overview"
        meta={refreshControl}
        description="Review applications, investigate reports and check the latest feedback."
        actions={
          <Link href={firstQueue} prefetch={false} className={buttonVariants()}>
            Review moderation queue{" "}
            <ArrowRight aria-hidden="true" data-icon="inline-end" />
          </Link>
        }
      />
      {afterHeader}
      <StatStrip
        items={[
          QueueCount({
            label: "Trusted applications",
            count: trustedPendingCount,
            href: "/admin/trusted-members",
            helper: "Pending review",
          }),
          QueueCount({
            label: "User reports",
            count: reports.pending,
            href: "/admin/moderation",
            helper: "Awaiting review",
          }),
          QueueCount({
            label: "Flagged content",
            count: moderation.pendingFlags,
            href: flagsHref,
            helper: "Pending review",
          }),
          {
            label: (
              <Link
                className="-my-2 inline-flex min-h-10 items-center gap-1 underline-offset-4 hover:underline"
                href="/admin/feedback"
                prefetch={false}
              >
                User feedback
                <ChevronRight className="size-3" aria-hidden="true" />
              </Link>
            ),
            value: feedbackCount.toLocaleString("en-US"),
            helper: "All submissions",
          },
        ]}
      />
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <QueueCard
          title="User submitted reports"
          icon={<Inbox aria-hidden="true" className="size-4" />}
          description={
            <>
              {reports.recentWeek} received in 7 days · {reports.resolved}{" "}
              resolved all time
            </>
          }
          href={reportTarget}
          action="View reports"
          empty="No open reports in this snapshot."
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="inline-flex items-center gap-2">
              High priority{" "}
              <Badge
                variant={reports.openHighPriority ? "destructive" : "outline"}
              >
                {reports.openHighPriority} open
              </Badge>
            </span>
            <Link
              className="inline-flex min-h-10 items-center underline underline-offset-4"
              href={reportsHref("under_review")}
              prefetch={false}
            >
              {reports.underReview} in review
            </Link>
            <Link
              className="inline-flex min-h-10 items-center underline underline-offset-4"
              href={reportsHref("escalated")}
              prefetch={false}
            >
              {reports.escalated} escalated
            </Link>
          </div>
          {reportPreview.length ? (
            <ul className="divide-y">
              {reportPreview.map((row) => (
                <PreviewRow
                  key={row.id}
                  title={humanize(row.reason, "Report")}
                  date={row.created_at}
                  href={reportsHref(row.status)}
                  priority={row.priority}
                  status={humanize(row.status)}
                />
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-7 text-center text-sm">
              No open reports in this snapshot.
            </p>
          )}
        </QueueCard>
        <QueueCard
          title="AI & system flags"
          icon={<Flag className="size-4" aria-hidden="true" />}
          description="Pending moderation items with the highest detection confidence first."
          href={flagsHref}
          action="View flags"
          empty="No pending flags in this snapshot."
        >
          {flaggedContent.length ? (
            <ul className="divide-y">
              {flaggedContent.map((row) => (
                <PreviewRow
                  key={row.id}
                  title={humanize(row.flag_type, "Flagged content")}
                  date={row.created_at}
                  href={flagsHref}
                  priority={
                    row.confidence_score === null
                      ? null
                      : deriveSeverity(row.confidence_score)
                  }
                  status={
                    row.confidence_score === null
                      ? "Pending review"
                      : `${Math.round(row.confidence_score * 100)}% confidence`
                  }
                />
              ))}
            </ul>
          ) : null}
        </QueueCard>
      </div>
    </AdminPage>
  );
}
