import { redirect } from "next/navigation";
import { AuthErrorNotice } from "@/components/auth/AuthErrorNotice";
import { getAuthUser } from "@/lib/supabase/auth-helpers";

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
  const noRedirect = getParam(searchParams, "noRedirect") === "1";

  if (error) {
    return (
      <AuthErrorNotice
        verification
        code={errorCode}
        returnTo={getParam(searchParams, "redirectAfterAuth")}
      />
    );
  }

  const { user } = await getAuthUser();
  if (user && !noRedirect) redirect("/home");

  const demoDateAnchor = getProjectCalendarDate(
    new Date(),
    "America/Los_Angeles",
  );
  const { enabled: demoEnabled } = await readPublicLandingDemoMode();

  // The root layout owns the main landmark; this is only a wrapper.
  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-background text-foreground">
      <SmoothScroll />
      <Hero demoDateAnchor={demoDateAnchor} />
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
      <LandingLazySections demoDateAnchor={demoDateAnchor} />
    </div>
  );
}
