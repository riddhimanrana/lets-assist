import type { Metadata } from "next";
import Link from "next/link";
import {
  CalendarDays,
  ClipboardList,
  Plug,
  LifeBuoy,
  Mail,
} from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import ContactClient from "./ContactClient";
import { organizationEmail } from "./organization-inquiry";
import { SupportActions } from "./SupportActions";

export const metadata: Metadata = {
  title: "Contact us",
  description:
    "Plan a volunteer project with Let’s Assist, ask about organization setup, or get help with your account and service records.",
};

const examples = [
  {
    icon: CalendarDays,
    heading: "Plan shifts",
    detail:
      "Turn the jobs on your event checklist into signup spots with times, capacity and reminders.",
  },
  {
    icon: ClipboardList,
    heading: "Keep one record of service",
    detail:
      "Choose how people check in, review hours and share a report with your advisor or board.",
  },
  {
    icon: Plug,
    heading: "Bring your tools",
    detail:
      "Ask about importing a roster, connecting Google Sheets or Calendar, or using a plugin available to your group.",
  },
];

export default function ContactPage() {
  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-8 px-4 py-8 sm:px-6 md:gap-12 md:py-12">
      <section className="grid min-w-0 grid-cols-1 items-start gap-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.18fr)] lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:gap-y-6">
        <div className="grid min-w-0 grid-cols-1 gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
            <p className="text-muted-foreground">For organizations</p>
            <a
              href="#support"
              className="inline-flex min-h-8 items-center gap-2 underline-offset-4 hover:underline"
            >
              <LifeBuoy aria-hidden="true" className="size-4" />
              Need support?
            </a>
          </div>
          <h1 className="max-w-md text-3xl font-semibold tracking-tight text-balance md:text-4xl">
            Plan your next volunteer project with us
          </h1>
          <p className="text-muted-foreground max-w-prose leading-7">
            Tell us what your school, club, troop or nonprofit is organizing and
            where you need a hand.
          </p>
          <a
            className="inline-flex min-h-9 w-fit max-w-full items-center gap-2 text-sm font-medium underline-offset-4 hover:underline"
            href={"mailto:" + organizationEmail}
          >
            <Mail className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 wrap-anywhere">{organizationEmail}</span>
          </a>
        </div>
        <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <ContactClient />
        </div>
        <div className="grid min-w-0 grid-cols-1 content-start gap-6">
          <ul className="grid content-start gap-5 border-y py-6">
            {examples.map(({ icon: Icon, heading, detail }) => (
              <li key={heading} className="flex gap-3">
                <Icon
                  className="text-muted-foreground mt-1 size-4 shrink-0"
                  aria-hidden="true"
                />
                <div className="grid gap-1">
                  <h2 className="font-medium">{heading}</h2>
                  <p className="text-muted-foreground text-sm leading-6">
                    {detail}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <div className="grid gap-2">
            <div className="flex flex-wrap gap-2">
              <Link
                href="/#org-tooling"
                className={buttonVariants({ variant: "outline" })}
              >
                Try the demo
              </Link>
              <Link
                href="/organization/create"
                className={buttonVariants({ variant: "outline" })}
              >
                Create an organization
              </Link>
            </div>
            <p className="text-muted-foreground text-sm">
              Creating an organization requires Trusted Member access.
            </p>
          </div>
        </div>
      </section>
      <section
        id="support"
        aria-labelledby="support-title"
        className="grid min-w-0 scroll-mt-24 grid-cols-1 gap-6 border-t pt-8 md:grid-cols-2 md:gap-12"
      >
        <div className="grid content-start gap-3">
          <h2
            id="support-title"
            className="text-xl font-semibold tracking-tight"
          >
            Volunteer and account support
          </h2>
          <p className="text-muted-foreground text-sm leading-6">
            For a schedule change or a correction to your hours, start with the
            project organizer. For sign-in issues, receipts or certificate
            questions, get help here.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/help"
              className={buttonVariants({ variant: "outline" })}
            >
              Help center
            </Link>
            <a
              href="mailto:support@lets-assist.com"
              className={buttonVariants()}
            >
              Email support
            </a>
          </div>
          <p className="text-muted-foreground text-sm wrap-anywhere">
            support@lets-assist.com
          </p>
        </div>
        <div className="grid content-start gap-3">
          <h2 className="text-xl font-semibold tracking-tight">
            Share product feedback
          </h2>
          <p className="text-muted-foreground text-sm leading-6">
            Tell us where you got stuck or what would make the next shift
            easier. Feedback goes to the Let’s Assist team.
          </p>
          <SupportActions />
        </div>
      </section>
    </div>
  );
}
