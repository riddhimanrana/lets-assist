"use client";

import { DemoProjectHours } from "./DemoProjectDetails";
import type { DemoProjectTotal } from "./organization-demo-data";
import { useState, type ReactNode } from "react";
import { examplePlugins, type DemoPlugins } from "./DemoPluginMarketplace";
import { Activity, Cable, FileSignature, Mail, Puzzle } from "lucide-react";
import { cn } from "@/lib/utils";

const panels = [
  { id: "activity", label: "Activity report", icon: Activity },
  { id: "waivers", label: "Project waivers", icon: FileSignature },
  { id: "sync", label: "Google sync", icon: Cable },
  { id: "plugins", label: "Plugins", icon: Puzzle },
  { id: "email", label: "Email outreach", icon: Mail },
] as const;

type Panel = (typeof panels)[number]["id"];

const examples = {
  waivers: {
    title: "Project waivers",
    description: "Check a project's requirements before opening its roster.",
    rows: [
      ["City Park Tree Planting", "Digital signature required"],
      ["Library Homework Help Night", "No waiver required"],
    ],
  },
  sync: {
    title: "Google sync",
    description:
      "Choose where your organization shares its reports and events.",
    rows: [
      ["Google Sheets", "Volunteer hours report"],
      ["Google Calendar", "Shared project calendar"],
    ],
  },
  email: {
    title: "Announcement review",
    description:
      "Preview who can receive an event announcement before queuing it.",
    rows: [
      ["Project", "City Park Tree Planting"],
      ["Selected groups", "Current members and past attendees"],
      ["Eligible after consent and deduplication", "24 recipients"],
      ["Delivery status", "Draft"],
    ],
  },
};

export function OrganizationDashboardDemo({
  summary,
  plugins,
  marketplace,
}: {
  plugins: DemoPlugins;
  marketplace: ReactNode;
  summary: {
    projectTotals: DemoProjectTotal[];
    totalHours: number;
    totalProjects: number;
    completedProjects: number;
  };
}) {
  const [active, setActive] = useState<Panel>("activity");
  const content =
    active === "activity"
      ? {
          title: "Activity report",
          description:
            "Service recorded across this example organization's projects.",
          rows: [
            [
              "Volunteer hours",
              summary.totalHours.toLocaleString("en-US", {
                maximumFractionDigits: 1,
              }),
            ],
            ["Projects", String(summary.totalProjects)],
            ["Completed projects", String(summary.completedProjects)],
          ],
        }
      : active === "plugins"
        ? {
            title: "Plugins",
            description:
              "Try a custom workflow with sample data. Your organization’s admins can review data access before installation.",
            rows: [
              [
                examplePlugins.city.title,
                plugins.city === "paused"
                  ? "Paused in demo"
                  : plugins.updated
                    ? "Updated in demo"
                    : "Example installation",
              ],
              [
                examplePlugins.welcome.title,
                plugins.welcome === "active"
                  ? "Enabled in demo"
                  : plugins.welcome === "paused"
                    ? "Paused in demo"
                    : "Available to try",
              ],
            ],
          }
        : examples[active];

  return (
    <section aria-label="Example organization dashboard" className="space-y-5">
      <div>
        <h3 className="text-xl font-semibold tracking-tight">
          Organization dashboard
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Explore the admin tools with sample data.
        </p>
      </div>
      <div className="grid items-start gap-4 md:grid-cols-[12rem_minmax(0,1fr)]">
        <div
          role="group"
          aria-label="Dashboard preview sections"
          className="grid grid-cols-2 gap-1 sm:grid-cols-3 md:grid-cols-1"
        >
          {panels.map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              aria-pressed={active === id}
              onClick={() => setActive(id)}
              className={cn(
                "flex min-h-10 items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-ring",
                active === id && "bg-muted font-medium",
              )}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {label}
            </button>
          ))}
        </div>
        <div
          aria-live="polite"
          className="min-w-0 rounded-xl border bg-background p-4 sm:p-6"
        >
          <h4 className="font-semibold">{content.title}</h4>
          <p className="mt-1 text-sm text-muted-foreground">
            {content.description}
          </p>
          <dl className="mt-4 divide-y">
            {content.rows.map(([label, value]) => (
              <div
                key={label}
                className="grid gap-1 py-2.5 text-sm sm:grid-cols-2"
              >
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium sm:text-right">{value}</dd>
              </div>
            ))}
          </dl>
          {active === "activity" && (
            <DemoProjectHours projects={summary.projectTotals} />
          )}
          {active === "plugins" && <div className="mt-4">{marketplace}</div>}
        </div>
      </div>
    </section>
  );
}
