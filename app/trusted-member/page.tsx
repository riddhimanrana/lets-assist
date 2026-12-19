import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldCheck, XCircle, Clock } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { readTrustedAccess } from "@/lib/organization/trusted-access";
import { TEXT_LINK_CLASS } from "@/lib/text-link";
import { PageHeader } from "@/components/layout/PageHeader";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button-variants";
import { SubmitTrustedMemberForm } from "./submit-form";

export const metadata: Metadata = {
  title: "Trusted Member access",
  description:
    "Apply to create organizations and list projects in public search.",
  robots: { index: false, follow: false },
};

function submissionDate(value: string | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(value));
}

export default async function TrustedMemberPage() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) redirect("/login?redirect=/trusted-member");
  const [access, profile] = await Promise.all([
    readTrustedAccess(supabase, user.id),
    supabase
      .from("profiles")
      .select("full_name")
      .eq("id", user.id)
      .maybeSingle(),
  ]);
  const date = submissionDate(access.submittedAt);
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-8 sm:px-6">
      <PageHeader
        title="Trusted Member access"
        description="Trusted Members can create organizations and publish projects in public search."
      />
      {access.state === "unavailable" ? (
        <ReadLoadError title="We couldn't check your application" />
      ) : access.state === "approved" ? (
        <>
          <Alert variant="success">
            <ShieldCheck aria-hidden />
            <AlertTitle>You’re a Trusted Member</AlertTitle>
            <AlertDescription>
              You can set up your group and start inviting volunteers.
            </AlertDescription>
          </Alert>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Link className={buttonVariants()} href="/organization/create">
              Create organization
            </Link>
            <Link
              className={buttonVariants({ variant: "outline" })}
              href="/projects/create"
            >
              Create project
            </Link>
          </div>
        </>
      ) : (
        <>
          {access.state === "declined" ? (
            <Alert variant="warning">
              <XCircle aria-hidden />
              <AlertTitle>Trusted Member access is unavailable</AlertTitle>
              <AlertDescription>
                For help with your application, email{" "}
                <a
                  className={TEXT_LINK_CLASS + " [overflow-wrap:anywhere]"}
                  href="mailto:support@lets-assist.com"
                >
                  support@lets-assist.com
                </a>
                .
              </AlertDescription>
            </Alert>
          ) : access.state === "pending" ? (
            <Alert role="status">
              <Clock aria-hidden />
              <AlertTitle>Your application is under review</AlertTitle>
              <AlertDescription>
                {date ? "Submitted " + date + ". " : ""}Check this page for a
                decision. You don’t need to apply again.
              </AlertDescription>
            </Alert>
          ) : (
            <SubmitTrustedMemberForm
              key={user.id}
              applicantId={user.id}
              defaultName={profile.data?.full_name || ""}
              defaultEmail={user.email || ""}
            />
          )}
          <p className="text-muted-foreground text-sm">
            You can already{" "}
            <Link className={TEXT_LINK_CLASS} href="/projects/create">
              create an unlisted project
            </Link>{" "}
            and share its link, or{" "}
            <Link className={TEXT_LINK_CLASS} href="/organization">
              join an organization
            </Link>{" "}
            with a code.
          </p>
        </>
      )}
    </div>
  );
}
