import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

export const metadata: Metadata = {
  title: "Frequently asked questions",
  description:
    "Find out how to organize volunteer shifts, check in, track service hours and share a certificate with your school.",
};

const faqs = [
  {
    question: "What is Let’s Assist?",
    answer:
      "Let’s Assist brings volunteer signups and proof of service together. A food bank can post packing and delivery shifts, check people in and publish reviewed hours. Each volunteer can then open a certificate or download a report for school.",
    action: ["Try the signup preview", "/#live-demo"],
  },
  {
    question: "Do I need an account to volunteer?",
    answer:
      "You can browse public projects without an account. When a project allows guest signups, use your email and keep the private receipt link to manage your shift. An account puts your projects and hours together on a dashboard.",
    action: ["Find a project", "/projects"],
  },
  {
    question: "How do I change a shift or cancel?",
    answer:
      "Open the project from My projects or your guest receipt. Check the date and time before cancelling. To switch shifts, check for an opening first, then sign up for the new time. If the event has passed, contact the organizer.",
    action: ["See how to manage a signup", "/help#projects-cancel"],
  },
  {
    question: "When will my hours show up?",
    answer:
      "For events that track hours, the organizer reviews attendance and publishes the credited time. If you’re missing a record, check the account or guest receipt you used and ask the organizer about the specific shift. Signup-only events don’t issue verified hours.",
    action: ["Find missing hours", "/help#projects-certificates"],
  },
  {
    question: "Can I use Let’s Assist for school service requirements?",
    answer:
      "You can share an individual certificate or export service for a semester. Verified and self-reported hours are labeled separately. Check which records, dates and activities your school or chapter accepts.",
    action: ["Prepare a school report", "/help#certificates-export"],
  },
  {
    question: "How is this different from SignUpGenius?",
    answer:
      "With Let’s Assist, a volunteer’s signup can become a reviewed record of service. Organizers can collect attendance with QR codes or check people in manually, review hours and publish certificates. If you only need a head count, choose signup only.",
    action: ["See the organizer tools", "/#org-tooling"],
  },
  {
    question: "Can I run one event without setting up an organization?",
    answer:
      "Yes. Sign in, start with a template or your own schedule, and share an unlisted project by link. Public listing depends on your publishing access. For a recurring program, an organization lets teammates coordinate events and review member hours.",
    action: ["Learn how to start a project", "/help#projects-creating"],
  },
  {
    question: "How do organizations get started?",
    answer:
      "Search for your group first. If it exists, use an invitation or ask its administrator for a six-digit join code. To create a group, request Trusted Member access. Once approved, you can set up the group, invite staff and publish your first event.",
    action: ["Find an organization", "/organization"],
  },
  {
    question: "Does my group need a plugin?",
    answer:
      "Organizations can run volunteer projects, manage members and review hours with the standard tools. Administrators can review optional plugins in Settings. Availability and data access depend on the plugin and organization.",
    action: ["Review plugin settings", "/help#organizations-plugins"],
  },
] as const;

export default function FAQPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <PageHeader
        title="Frequently asked questions"
        description="From picking a shift to sharing proof of service."
      />
      <Accordion className="mt-6 w-full" defaultValue={[faqs[0].question]}>
        {faqs.map(({ question, answer, action }) => (
          <AccordionItem key={question} value={question}>
            <AccordionTrigger headingLevel={2} className="gap-3 py-4 text-base">
              {question}
            </AccordionTrigger>
            <AccordionContent className="max-w-prose text-sm leading-6">
              <p className="text-muted-foreground">{answer}</p>
              <Link className="font-medium" href={action[1]} prefetch={false}>
                {action[0]} <ArrowRight aria-hidden className="inline size-4" />
              </Link>
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
      <section className="mt-10 flex flex-col gap-4 border-t pt-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid gap-1">
          <h2 className="font-medium">Still have a question?</h2>
          <p className="text-muted-foreground text-sm">
            Find step-by-step instructions or ask us directly.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/help" className={buttonVariants({ variant: "outline" })}>
            Help center
          </Link>
          <Link href="/contact" className={buttonVariants()}>
            Contact support
          </Link>
        </div>
      </section>
    </div>
  );
}
