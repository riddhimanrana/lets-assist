"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import dynamic from "next/dynamic";
import {
  BarChart3,
  Building2,
  Bug,
  FileSpreadsheet,
  Lightbulb,
  Mail,
  Plug,
  type LucideIcon,
} from "lucide-react";

import { ArrowRightIcon, useAnimatedIcon } from "@/components/icons/animated";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { OrganizationRequestDialog } from "./OrganizationRequestDialog";
import { useAuth } from "@/hooks/useAuth";

const FeedbackDialog = dynamic(() =>
  import("@/components/feedback/FeedbackDialog").then(
    (mod) => mod.FeedbackDialog,
  ),
);

type ContactAction = {
  title: string;
  description: string;
  buttonLabel: string;
  icon: LucideIcon;
  href?: string;
  onClick?: () => void;
  organizationDialog?: boolean;
};

const trustedOrganizations = [
  { name: "DVHigh CSF", logo: "/logos/dvhigh-csf.png" },
  { name: "Troop 941", logo: "/logos/troop941.png" },
  { name: "Dougherty Valley High School", logo: "/logos/dvhs.png" },
  { name: "Windemere Ranch Middle School", logo: "/logos/wrms.png" },
];

const organizationServices = [
  {
    title: "Google Sheets + Calendar syncing",
    description:
      "Keep rosters, hours, signup data, volunteer slots, and reminders connected to the tools your team already uses.",
    icon: FileSpreadsheet,
  },
  {
    title: "Custom plugins",
    description:
      "Build around private workflows, imports, membership rules, approvals, and school-specific operations.",
    icon: Plug,
  },
  {
    title: "Analytics dashboards",
    description:
      "Track verified hours, member progress, project turnout, exports, and CSF-ready reporting from one view.",
    icon: BarChart3,
  },
];

export default function ContactClient() {
  const { user, loading } = useAuth();
  const contactIcon = useAnimatedIcon();
  const [showFeedbackDialog, setShowFeedbackDialog] = useState(false);
  const [organizationDialogOpen, setOrganizationDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedbackType, setFeedbackType] = useState<"issue" | "idea" | "other">(
    "issue",
  );

  function feedbackAction(type: "idea" | "issue") {
    if (!user?.email) {
      const subject = type === "idea" ? "Feature idea" : "Bug report";
      return {
        href:
          "mailto:support@lets-assist.com?subject=" +
          encodeURIComponent(subject),
      };
    }
    return {
      onClick: () => {
        setFeedbackType(type);
        setShowFeedbackDialog(true);
      },
    };
  }

  const contactActions: ContactAction[] = [
    {
      title: "Need help?",
      description:
        "For account, signup, certificate, or platform support, reach out and we’ll guide you from there.",
      buttonLabel: "Contact support",
      icon: Mail,
      href: "mailto:support@lets-assist.com",
    },
    {
      title: "Found a bug?",
      description:
        "Tell us what happened and what you expected. Leave out passwords and private records.",
      buttonLabel: "Report bug",
      icon: Bug,
      ...feedbackAction("issue"),
    },
    {
      title: "Have a feature idea?",
      description: "Tell us what you want to do and where you get stuck.",
      buttonLabel: "Suggest feature",
      icon: Lightbulb,
      ...feedbackAction("idea"),
    },
    {
      title: "Setting up an organization?",
      description:
        "Get help with your first project, member imports, or integrations.",
      buttonLabel: "Talk to our team",
      icon: Building2,
      organizationDialog: true,
    },
  ];

  return (
    <>
      <Dialog
        open={organizationDialogOpen}
        onOpenChange={(open) => {
          if (!saving) setOrganizationDialogOpen(open);
        }}
      >
        <div className="mx-auto grid w-full max-w-6xl gap-12 px-4 py-8 sm:px-6 md:py-12">
          <section className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:gap-16">
            <div className="grid content-start gap-6">
              <div className="grid gap-3">
                <p className="text-muted-foreground text-sm font-medium">
                  For organizations
                </p>
                <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                  Talk to our team.
                </h1>
                <p className="text-muted-foreground max-w-prose text-base leading-7">
                  Need help setting up signups or tracking volunteer hours? Tell
                  us how your group works and which tools you use.
                </p>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <DialogTrigger
                  render={
                    <Button {...contactIcon.triggerProps} disabled={loading}>
                      Contact us
                      <ArrowRightIcon
                        ref={contactIcon.ref}
                        size={16}
                        data-icon="inline-end"
                        aria-hidden="true"
                      />
                    </Button>
                  }
                />
                <Link
                  className={buttonVariants({ variant: "outline" })}
                  href="/organization/create"
                >
                  Create an organization
                </Link>
              </div>

              <div className="grid gap-4 border-t pt-6">
                <p className="text-muted-foreground text-sm">
                  Trusted by organizations like
                </p>
                <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
                  {trustedOrganizations.map((organization) => (
                    <div
                      key={organization.name}
                      className="flex min-h-11 items-center"
                    >
                      {organization.logo ? (
                        <Image
                          src={organization.logo}
                          alt={organization.name}
                          width={132}
                          height={52}
                          className="max-h-10 w-auto object-contain opacity-70 grayscale"
                        />
                      ) : (
                        <span className="text-muted-foreground text-sm font-medium">
                          {organization.name}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <ul className="grid content-start gap-6">
              {organizationServices.map((service) => (
                <li key={service.title} className="flex gap-3">
                  <service.icon
                    className="text-muted-foreground mt-1 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <div className="grid gap-1">
                    <h2 className="font-medium">{service.title}</h2>
                    <p className="text-muted-foreground text-sm leading-6">
                      {service.description}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="grid gap-4">
            <h2 className="text-lg font-semibold tracking-tight">
              Other ways to reach us
            </h2>
            <ul className="divide-y border-y">
              {contactActions.map((action) => {
                const Icon = action.icon;
                const actionButton = action.organizationDialog ? (
                  <DialogTrigger
                    render={
                      <Button variant="outline" disabled={loading}>
                        {action.buttonLabel}
                      </Button>
                    }
                  />
                ) : action.href ? (
                  <a
                    className={buttonVariants({ variant: "outline" })}
                    href={action.href}
                  >
                    {action.buttonLabel}
                  </a>
                ) : (
                  <Button variant="outline" onClick={action.onClick}>
                    {action.buttonLabel}
                  </Button>
                );

                return (
                  <li
                    key={action.title}
                    className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:gap-6"
                  >
                    <div className="flex min-w-0 flex-1 gap-3">
                      <Icon
                        className="text-muted-foreground mt-1 size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <div className="grid gap-1">
                        <h3 className="font-medium">{action.title}</h3>
                        <p className="text-muted-foreground max-w-prose text-sm leading-6">
                          {action.description}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 pl-7 sm:pl-0">{actionButton}</div>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        {organizationDialogOpen && (
          <OrganizationRequestDialog
            key={user?.id ?? "guest"}
            userId={user?.id}
            email={user?.email}
            loading={loading}
            saving={saving}
            setSaving={setSaving}
            onClose={() => setOrganizationDialogOpen(false)}
          />
        )}
      </Dialog>

      {showFeedbackDialog && (
        <FeedbackDialog
          onOpenChangeAction={setShowFeedbackDialog}
          initialType={feedbackType}
        />
      )}
    </>
  );
}
