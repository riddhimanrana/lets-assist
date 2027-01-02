import { WebsiteData } from "@/lib/i18n/StructuredData";
import { redirect } from "next/navigation";
import Link from "next/link";
import { AlertCircle } from "lucide-react";

import { getAuthUser } from "@/lib/supabase/auth-helpers";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button-variants";

import { Hero } from "./_components/Hero";
import { homepageMetadata } from "./homepage-metadata";
import { HomeDemoExperience } from "@/components/home/HomeDemoExperience";
import { HomeGreeting } from "@/components/home/HomeGreeting";
import { readPublicLandingDemoMode } from "@/lib/home/landing-demo-mode";
import { LandingLazySections } from "./LandingLazySections";
import SmoothScroll from "./_components/SmoothScroll";
import { getProjectCalendarDate } from "@/lib/projects/recurrence-occurrence-dates";

// This page calls getAuthUser() which reads cookies — it must be dynamic.
// Without this, Next.js attempts a build-time prerender and fails when
// Supabase env vars are not available at build time.
export const dynamic = "force-dynamic";

export const metadata = homepageMetadata;

type SearchParams = Record<string, string | string[] | undefined>;

const getParam = (searchParams: SearchParams | undefined, key: string) => {
  const value = searchParams?.[key];
  return Array.isArray(value) ? value[0] : value;
};

export default async function HomePage(props: {
  searchParams: Promise<SearchParams>;
}) {
  const searchParams = await props.searchParams;
  const error = getParam(searchParams, "error");
  const errorCode = getParam(searchParams, "error_code");
  const errorDescription = getParam(searchParams, "error_description");
  const noRedirect = getParam(searchParams, "noRedirect") === "1";

  if (error && errorDescription) {
    const message =
      errorCode === "otp_expired" || errorCode === "invalid_grant"
        ? "This link is invalid or has expired. Request a new confirmation email."
        : "We couldn't verify your email. Try the link in your latest confirmation email.";

    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <Card className="w-full max-w-95">
          <CardHeader className="text-center">
            <CardTitle className="flex items-center justify-center gap-2 text-destructive">
              <AlertCircle className="size-6 shrink-0" aria-hidden="true" />
              <h1>Email verification error</h1>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-center text-muted-foreground">
            <p>{message}</p>
            <p>
              Still having trouble?{" "}
              <Link
                href="/contact"
                className="text-primary underline underline-offset-2"
              >
                Contact support
              </Link>
            </p>
          </CardContent>
          <CardFooter className="flex-wrap justify-center gap-2">
            <Link
              href="/login"
              className={buttonVariants({ variant: "outline" })}
            >
              Back to login
            </Link>
            <Link href="/" className={buttonVariants()}>
              Go to home
            </Link>
          </CardFooter>
        </Card>
      </div>
    );
  }

  const { user } = await getAuthUser();
  if (user && !noRedirect) redirect("/home");

  const { enabled: demoEnabled } = await readPublicLandingDemoMode();

  // The root layout owns the main landmark; this is only a wrapper.
  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-background text-foreground">
      <WebsiteData locale="en" />
      <SmoothScroll />
      <Hero
        demoDateAnchor={getProjectCalendarDate(
          new Date(),
          "America/Los_Angeles",
        )}
      />
      {demoEnabled === true && (
        <div
          data-nosnippet
          className="mx-auto grid w-full max-w-6xl gap-4 px-4 py-8 sm:px-6"
        >
          <p className="text-lg font-semibold">
            <HomeGreeting
              name={
                typeof user?.user_metadata?.full_name === "string"
                  ? user.user_metadata.full_name
                  : null
              }
            />
          </p>
          <HomeDemoExperience showGreeting={false} />
        </div>
      )}
      <LandingLazySections />
    </div>
  );
}
