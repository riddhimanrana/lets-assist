import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { buttonVariants } from "@/components/ui/button-variants";

const orgFeatures = [
  {
    title: "Plan your projects",
    desc: "Set shifts, choose a signing method, and review waiver requirements across projects.",
  },
  {
    title: "Reach volunteers",
    desc: "Prepare an event email for subscribed members, past attendees, or imported contacts. Review the recipients before queuing it.",
  },
  {
    title: "Report on service",
    desc: "See hours by project and date, export a report, or sync it to a connected Google Sheet.",
  },
  {
    title: "Manage your organization",
    desc: "Manage member access and plugins, and sync organization projects to a shared Google Calendar.",
  },
];

const createHref = "/organization/create";

// The heading, features and links have no browser dependencies, so they are
// in the first response. `children` is the slot for the client-only demo.
export function OrgToolingIntro({ children }: { children: ReactNode }) {
  return (
    <section id="org-tooling" className="scroll-mt-20 py-16 sm:py-20">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <div className="mx-auto max-w-3xl text-center">
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Your organization dashboard
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm text-muted-foreground sm:text-base">
            Explore a fictional organization as its admin. Choose a dashboard
            section to see how the team plans events, reviews waivers, and
            reaches volunteers.
          </p>
        </div>

        {children}

        <div className="mt-8 grid gap-x-8 border-y sm:grid-cols-2 lg:grid-cols-4">
          {orgFeatures.map((feature) => (
            <div
              key={feature.title}
              className="border-b py-6 last:border-b-0 sm:[&:nth-last-child(-n+2)]:border-b-0 lg:border-b-0"
            >
              <h3 className="text-lg font-semibold">{feature.title}</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                {feature.desc}
              </p>
            </div>
          ))}
        </div>
        <div className="mt-8 flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <span>Integrations</span>
            <Image
              src="/resources/google-sheets-logo-2026.png"
              alt="Google Sheets"
              width={24}
              height={24}
              className="size-6 object-contain"
            />
            <Image
              src="/resources/google-calendar-logo-2026.png"
              alt="Google Calendar"
              width={24}
              height={24}
              className="size-6 object-contain"
            />
            <span>Sheets and Calendar</span>
          </div>
          <div className="flex flex-col items-start gap-1.5 sm:items-end">
            <Link
              href={createHref}
              className={buttonVariants({
                size: "lg",
                className: "w-full gap-2 sm:w-auto",
              })}
            >
              Set up an organization{" "}
              <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
            <p className="text-xs text-muted-foreground">
              Requires a Trusted Member account.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

// Stands in for the interactive demo until its chunk loads, and for good when
// JavaScript is off. It is sized by its content, so the demo that replaces it
// is taller and moves the sections below it.
export function OrgToolingDemoFallback() {
  return (
    <div className="mx-auto mt-12 w-full max-w-2xl rounded-2xl border border-dashed bg-card p-4 text-center sm:p-6">
      <p className="text-sm font-semibold text-foreground">
        Interactive organization demo
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        The demo runs in your browser and needs JavaScript.
      </p>
    </div>
  );
}
