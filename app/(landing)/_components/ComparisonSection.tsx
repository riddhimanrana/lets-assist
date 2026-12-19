"use client";

import { useState } from "react";
import { useHydrated } from "@/hooks/useHydrated";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Check,
  QrCode,
  Award,
  Users,
  BarChart3,
  Clock,
  Shield,
  Calendar,
  FileText,
  Mail,
  ChevronDown,
} from "lucide-react";
import Image from "next/image";
import { ComparisonTextFlip } from "./ComparisonTextFlip";
import { ComparisonSources } from "./ComparisonSources";

const flipWords = ["signups", "attendance", "hours", "certificates"];

interface ComparisonFeature {
  name: string;
  description: string;
  letsAssist: true | string;
  signupGenius: true | string;
  highlight?: boolean;
  icon: React.ComponentType<{ className?: string }>;
}

const comparisonFeatures: ComparisonFeature[] = [
  {
    name: "QR check-in and check-out",
    description: "Contactless attendance verification",
    letsAssist: true,
    // Their overview describes QR attendance scanning for event tickets.
    signupGenius: "Ticket QR scans",
    highlight: true,
    icon: QrCode,
  },
  {
    name: "Service records",
    description: "What you can share after a shift",
    letsAssist: "PDF certificate",
    signupGenius: "CSV hours report",
    highlight: true,
    icon: Award,
  },
  {
    name: "Hours in reports",
    description: "Which time appears in a volunteer’s record",
    letsAssist: "Reviewed hours",
    signupGenius: "Signed-up hours",
    highlight: true,
    icon: Shield,
  },
  {
    name: "Organization roles",
    description: "Share responsibility for running a group",
    letsAssist: "Admin, staff, member",
    signupGenius: "Paid sub-admins",
    icon: Users,
  },
  {
    name: "Personal dashboard",
    description: "What volunteers can find in their account",
    letsAssist: "Shifts and hours",
    signupGenius: "Sign-up lists",
    icon: BarChart3,
  },
  {
    name: "Hours CSV exports",
    description: "Export hours for your records",
    letsAssist: true,
    // Their hours report, with CSV export, is listed for paid plans.
    signupGenius: "Gold and Platinum",
    icon: FileText,
  },
  {
    name: "Calendar sync",
    description: "Keep upcoming shifts on your calendar",
    letsAssist: "Google Calendar",
    signupGenius: "Paid calendar feeds",
    icon: Calendar,
  },
  {
    name: "Email confirmations",
    description: "Automated signup confirmations",
    letsAssist: true,
    signupGenius: true,
    icon: Mail,
  },
  {
    name: "Multiple dates and shifts",
    description: "Offer several time slots on one signup",
    letsAssist: true,
    signupGenius: true,
    icon: Clock,
  },
  {
    name: "Waivers",
    description: "Collect a signed release from participants",
    letsAssist: "PDF with signer fields",
    signupGenius: "Online waiver forms",
    icon: Shield,
  },
];

// Both examples are illustrative, with no live project or provider actions.
function ExampleWorkflows() {
  return (
    <div className="mx-auto mb-10 grid max-w-4xl gap-5 md:grid-cols-2">
      <Card className="gap-4 px-5 py-5">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>lets-assist.com/projects</span>
          <span>Sample project</span>
        </div>
        <h3 className="text-lg font-semibold">Explore opportunities</h3>
        <div className="flex gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-muted">
            <Users aria-hidden="true" className="size-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold">Community food drive</p>
              <Badge variant="neutral" className="text-foreground">
                Open
              </Badge>
            </div>
            <p className="text-muted-foreground">
              9:00 AM – 11:00 AM · Sorting team
            </p>
          </div>
        </div>
        <details className="group border-y">
          <summary className="focus-visible:ring-ring flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-md font-medium focus-visible:ring-2 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
            View details
            <ChevronDown
              aria-hidden="true"
              className="size-4 group-open:rotate-180"
            />
          </summary>
          <p className="text-muted-foreground pb-3 leading-relaxed">
            Help sort donations into pantry boxes. Meet the team by the loading
            dock and check in with the shift lead.
          </p>
        </details>
        <ol className="grid gap-3">
          {(
            [
              [QrCode, "Check in at 9:00 AM"],
              [Clock, "Check out at 10:30 AM"],
              [Award, "Get a certificate for 90 minutes once approved"],
            ] as const
          ).map(([Icon, text]) => (
            <li key={text} className="flex items-center gap-3">
              <Icon
                aria-hidden="true"
                className="text-muted-foreground size-4 shrink-0"
              />
              {text}
            </li>
          ))}
        </ol>
      </Card>
      <Card className="gap-4 px-5 py-5">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>signupgenius.com</span>
          <span>Illustrative mock</span>
        </div>
        <div className="flex items-center gap-3">
          <Image
            src="/resources/signupgenius-logo.jpg"
            alt=""
            width={32}
            height={32}
            className="rounded-md"
          />
          <div>
            <h3 className="font-semibold">SignUpGenius</h3>
            <p className="text-muted-foreground text-xs">Sign-up sheet</p>
          </div>
        </div>
        <div className="bg-background flex items-center justify-center gap-2 rounded-md border p-2">
          <span className="text-muted-foreground text-xs">AD</span>
          <span className="text-xs font-semibold text-foreground">
            Ads show on the free plan
          </span>
        </div>
        <div>
          <p className="font-medium">Volunteer Signup Sheet</p>
          <ul className="mt-2 divide-y border-y">
            {[
              "9:00 AM – Sorting",
              "10:00 AM – Packing",
              "11:00 AM – Pickup",
            ].map((slot) => (
              <li
                key={slot}
                className="flex items-center justify-between gap-2 py-2.5 text-sm"
              >
                <span>{slot}</span>
                <span className="text-muted-foreground tabular-nums">3/5</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-muted-foreground text-xs">
          The hours report uses the time people signed up for.
        </p>
      </Card>
    </div>
  );
}

function Included() {
  return (
    <div className="flex h-5 w-5 sm:h-6 sm:w-6 items-center justify-center rounded-full bg-primary/15 mx-auto">
      <Check
        aria-hidden="true"
        className="h-3 w-3 sm:h-4 sm:w-4 text-foreground dark:text-primary"
      />
      <span className="sr-only">Included</span>
    </div>
  );
}

function ComparisonRow({ feature }: { feature: ComparisonFeature }) {
  return (
    <tr
      className={`border-b border-border/50 ${feature.highlight ? "bg-primary/5" : ""}`}
    >
      <TableCell className="py-3 sm:py-4 px-2 sm:px-4 whitespace-normal">
        <div className="flex items-center gap-2 sm:gap-3">
          <div
            className={`hidden sm:block rounded-lg p-1 sm:p-1.5 shrink-0 ${feature.highlight ? "bg-primary/15 text-foreground dark:text-primary" : "bg-muted text-muted-foreground"}`}
          >
            <feature.icon className="h-3 w-3 sm:h-4 sm:w-4" />
          </div>
          <div className="min-w-0">
            <div
              className={`flex flex-wrap items-center gap-1.5 text-xs sm:text-sm font-medium leading-tight text-foreground ${feature.highlight ? "dark:text-primary" : ""}`}
            >
              <span className="min-w-0 wrap-break-word">{feature.name}</span>
              {feature.highlight && (
                <Badge
                  variant="outline"
                  className="text-[8px] sm:text-[10px] py-0 px-1 sm:px-1.5 border-primary/30 text-foreground dark:text-primary"
                >
                  Key
                </Badge>
              )}
            </div>
            <p className="text-[10px] sm:text-xs text-muted-foreground hidden sm:block">
              {feature.description}
            </p>
          </div>
        </div>
      </TableCell>
      <TableCell className="py-3 sm:py-4 px-2 sm:px-4 text-center leading-tight whitespace-normal">
        {feature.letsAssist === true ? (
          <Included />
        ) : (
          <span className="text-xs font-medium text-foreground wrap-anywhere">
            {feature.letsAssist}
          </span>
        )}
      </TableCell>
      <TableCell className="py-3 sm:py-4 px-2 sm:px-4 text-center leading-tight whitespace-normal">
        {feature.signupGenius === true ? (
          <Included />
        ) : (
          <span className="text-xs text-foreground wrap-anywhere">
            {feature.signupGenius}
          </span>
        )}
      </TableCell>
    </tr>
  );
}

export default function ComparisonSection() {
  const ready = useHydrated();
  const [showAllFeatures, setShowAllFeatures] = useState(false);
  const visibleFeatures = showAllFeatures
    ? comparisonFeatures
    : comparisonFeatures.slice(0, 6);

  return (
    <section
      id="comparison"
      className="py-16 sm:py-24 relative overflow-hidden"
    >
      <div className="relative mx-auto w-full max-w-6xl px-4 sm:px-6">
        <div className="mx-auto mb-10 max-w-2xl text-center">
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Compare volunteer tools
          </h2>
          <p className="text-muted-foreground mt-4 text-base leading-relaxed">
            See how each product handles{" "}
            <ComparisonTextFlip words={flipWords} />
          </p>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed">
            A volunteer books two hours and leaves after 90 minutes. In
            Let&apos;s Assist, you can review their checkout time and issue a
            certificate for the 90 minutes they served.
          </p>
        </div>
        <ExampleWorkflows />

        {/* Feature comparison table */}
        <div className="mx-auto max-w-4xl mb-12 sm:mb-16">
          <Card className="gap-0 py-0">
            {/* A plain table, not the Table primitive: the primitive wraps
                itself in a horizontal scroll region, and this table is laid
                out to fit a 320px phone by wrapping instead of scrolling. */}
            <table
              aria-label="Let's Assist and SignUpGenius feature comparison"
              aria-describedby="comparison-sources"
              className="w-full table-fixed caption-bottom text-sm"
            >
              <TableHeader>
                <TableRow className="border-b border-border bg-muted/30">
                  <TableHead className="h-auto py-3 sm:py-5 px-3 sm:px-4 text-left text-sm sm:text-base font-bold text-foreground whitespace-normal">
                    Feature comparison
                  </TableHead>
                  <TableHead className="h-auto py-3 sm:py-5 px-2 sm:px-4 text-center w-[28%] sm:w-40 whitespace-normal">
                    <div className="flex flex-col items-center gap-1 sm:gap-1.5">
                      <div className="rounded-xl bg-primary/20 flex items-center justify-center shadow-sm">
                        <Image
                          src="/logo.png"
                          alt=""
                          width={28}
                          height={28}
                          className="opacity-90 w-6 h-6 sm:w-7 sm:h-7"
                        />
                      </div>
                      <span className="text-xs sm:text-sm font-bold text-foreground dark:text-primary tracking-tight">
                        Let&apos;s Assist
                      </span>
                    </div>
                  </TableHead>
                  <TableHead className="h-auto py-3 sm:py-5 px-2 sm:px-4 text-center w-[28%] sm:w-40 whitespace-normal">
                    <div className="flex flex-col items-center gap-1 sm:gap-1.5">
                      <Image
                        src="/resources/signupgenius-logo.jpg"
                        alt=""
                        width={28}
                        height={28}
                        className="rounded-lg w-6 h-6 sm:w-7 sm:h-7"
                      />
                      <span className="text-[10px] sm:text-sm leading-tight font-semibold text-muted-foreground tracking-tight">
                        SignUp
                        <wbr />
                        Genius
                      </span>
                    </div>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody id="comparison-features">
                {visibleFeatures.map((feature) => (
                  <ComparisonRow key={feature.name} feature={feature} />
                ))}
              </TableBody>
            </table>
            {comparisonFeatures.length > 6 && (
              <div className="p-3 sm:p-4 text-center border-t border-border/50 bg-muted/20">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-controls="comparison-features"
                  aria-expanded={showAllFeatures}
                  disabled={!ready}
                  onClick={() => setShowAllFeatures((current) => !current)}
                  className="text-foreground hover:text-foreground hover:bg-primary/10 dark:text-primary dark:hover:text-primary/80 text-xs sm:text-sm"
                >
                  {showAllFeatures
                    ? "Show fewer features"
                    : `Show all ${comparisonFeatures.length} features`}
                  <ChevronDown
                    aria-hidden="true"
                    className={showAllFeatures ? "rotate-180" : undefined}
                  />
                </Button>
              </div>
            )}
          </Card>
          <ComparisonSources />
        </div>
      </div>
    </section>
  );
}
