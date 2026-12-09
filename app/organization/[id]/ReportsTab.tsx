"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import {
  Activity,
  ArrowUpRight,
  Blocks,
  Cable,
  FileSignature,
  Mail,
  Settings,
  Users,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { OrganizationActivityReport } from "./reports/OrganizationActivityReport";
import { OrganizationWaiverRegister } from "./reports/OrganizationWaiverRegister";
import { StaffSheetStatus } from "./reports/StaffSheetStatus";

const OrganizationPluginSettings = dynamic(
  () => import("./settings/OrganizationPluginSettings"),
);
const OrganizationSheetsSettings = dynamic(
  () => import("./settings/OrganizationSheetsSettings"),
);
const OrganizationCalendarSettings = dynamic(
  () => import("./settings/OrganizationCalendarSettings"),
);

const sections = [
  { key: "activity", label: "Activity report", icon: Activity },
  { key: "waivers", label: "Project waivers", icon: FileSignature },
  { key: "sync", label: "Google sync", icon: Cable },
  { key: "plugins", label: "Plugins", icon: Blocks },
] as const;

export default function ReportsTab({
  organizationId,
  organizationName,
  organizationSlug,
  userRole,
  sheetsWorkerEnabled,
  calendarWorkerEnabled,
}: {
  organizationId: string;
  organizationName: string;
  organizationSlug?: string;
  userRole: string | null;
  sheetsWorkerEnabled: boolean;
  calendarWorkerEnabled: boolean;
}) {
  const params = useSearchParams();
  const isAdmin = userRole === "admin";
  if (!isAdmin && userRole !== "staff") return null;
  const slug = organizationSlug || organizationId;
  const path = `/organization/${encodeURIComponent(slug)}`;
  const available = sections.filter(
    (section) => section.key !== "plugins" || isAdmin,
  );
  const active =
    available.find((section) => section.key === params.get("view"))?.key ||
    "activity";
  const linkClass =
    "flex min-h-10 items-center gap-2.5 rounded-md px-3 py-2 text-sm focus-visible:outline-ring hover:bg-muted";
  const integrationProps = {
    organizationId,
    organizationSlug: slug,
    organizationName,
  };
  return (
    <div className="grid gap-6">
      <PageHeader
        headingLevel={2}
        title="Organization dashboard"
        description={
          isAdmin
            ? "Manage volunteer activity, outreach, and organization settings."
            : "Review volunteer activity, project waivers, and reporting connections."
        }
        actions={
          isAdmin && (
            <Link className={buttonVariants()} href={`${path}/outreach`}>
              <Mail aria-hidden="true" />
              Email outreach
            </Link>
          )
        }
      />
      <div className="grid items-start gap-6 lg:grid-cols-[12rem_minmax(0,1fr)]">
        <nav
          aria-label="Dashboard sections"
          className="grid grid-cols-2 gap-1 border-b pb-3 sm:grid-cols-3 lg:sticky lg:top-20 lg:grid-cols-1 lg:border-b-0 lg:border-r lg:pr-3"
        >
          {available.map(({ key, label, icon: Icon }) => (
            <Link
              key={key}
              href={`${path}?tab=reports&view=${key}`}
              scroll={false}
              onClick={(event) => {
                if (
                  event.button ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey
                )
                  return;
                event.preventDefault();
                if (active !== key)
                  window.history.pushState(null, "", event.currentTarget.href);
              }}
              aria-current={active === key ? "page" : undefined}
              className={cn(
                linkClass,
                active === key
                  ? "bg-muted text-foreground font-medium"
                  : "text-muted-foreground",
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {label}
            </Link>
          ))}
          {isAdmin && (
            <>
              <Link
                href={`${path}/settings?section=members`}
                className={linkClass}
              >
                <Users className="size-4" aria-hidden="true" />
                Member controls
                <ArrowUpRight className="ml-auto size-3" aria-hidden="true" />
              </Link>
              <Link href={`${path}/settings`} className={linkClass}>
                <Settings className="size-4" aria-hidden="true" />
                Settings
                <ArrowUpRight className="ml-auto size-3" aria-hidden="true" />
              </Link>
            </>
          )}
        </nav>
        <div className="grid min-w-0 gap-5" key={organizationId}>
          {active === "activity" && (
            <OrganizationActivityReport organizationId={organizationId} />
          )}
          {active === "waivers" && (
            <OrganizationWaiverRegister organizationId={organizationId} />
          )}
          {active === "sync" &&
            (isAdmin ? (
              <>
                <OrganizationSheetsSettings
                  {...integrationProps}
                  autoSyncWorkerEnabled={sheetsWorkerEnabled}
                />
                <OrganizationCalendarSettings
                  {...integrationProps}
                  autoSyncWorkerEnabled={calendarWorkerEnabled}
                />
              </>
            ) : (
              <StaffSheetStatus
                organizationId={organizationId}
                autoSyncWorkerEnabled={sheetsWorkerEnabled}
              />
            ))}
          {active === "plugins" && isAdmin && (
            <OrganizationPluginSettings
              organizationId={organizationId}
              organizationName={organizationName}
            />
          )}
        </div>
      </div>
    </div>
  );
}
