import { safeConsole } from "@/lib/safe-console";
import React, { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { isRetryableSupabaseAuthError } from "@/lib/supabase/auth-errors";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { redirect } from "next/navigation";
import { EmailVerificationToast } from "@/components/auth/EmailVerificationToast";
import { EmailConfirmationModal } from "@/components/auth/EmailConfirmationModal";
import { PageHeader } from "@/components/layout/PageHeader";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { NoAvatar } from "@/components/shared/NoAvatar";
import { Metadata } from "next";
import { ProjectsInfiniteScroll } from "@/components/projects/ProjectsInfiniteScroll";
import { PluginFeedSection } from "@/components/plugins/PluginFeedSection";
import { HomeOrganizationLinks } from "@/components/home/HomeOrganizationLinks";
import { checkSuperAdmin } from "@/app/admin/server/auth";
import { hasSuperAdminMetadata } from "@/lib/auth/super-admin";
import { withRetryableSupabaseQuery } from "@/lib/supabase/retry-query";
import { HomeHeaderActions } from "./HomeHeaderActions";

export const metadata: Metadata = {
  title: "Home",
  description:
    "Find and join local volunteer projects. Connect with your community and make a difference today.",
};

interface HomePageProps {
  searchParams: Promise<{ next?: string }>;
}

export default async function Home({ searchParams }: HomePageProps) {
  const { next } = await searchParams;
  const supabase = await createClient();

  // Get the current user using getClaims() for better performance
  const { user, error: userError } = await getAuthUser();
  if (isRetryableSupabaseAuthError(userError))
    throw new Error("Account verification is temporarily unavailable.");
  if (userError || !user) {
    redirect("/login?redirect=/home");
  }

  // Only a positive claim needs a fresh admin and MFA check for the shortcut.
  // The admin routes and actions always perform their own authorization.
  const [profileResult, admin] = await Promise.all([
    withRetryableSupabaseQuery(() =>
      supabase
        .from("profiles")
        .select("full_name, avatar_url")
        .eq("id", user.id)
        .maybeSingle(),
    ),
    hasSuperAdminMetadata(user) ? checkSuperAdmin() : { isAdmin: false },
  ]);

  const { data: profileData, error: profileError } = profileResult as {
    data: {
      full_name: string | null;
      avatar_url: string | null;
    } | null;
    error: { message?: string } | null;
  };

  if (profileError) {
    safeConsole.warn("[Home] Failed to load profile data:", profileError);
  }
  const authMetadata = user.user_metadata as
    Record<string, unknown> | null | undefined;
  const displayName =
    profileData?.full_name ||
    (typeof authMetadata?.full_name === "string"
      ? authMetadata.full_name
      : null) ||
    (typeof authMetadata?.name === "string" ? authMetadata.name : null) ||
    (typeof authMetadata?.display_name === "string"
      ? authMetadata.display_name
      : null);
  const userName =
    displayName || user.email?.split("@")[0] || "Let's Assist user";

  return (
    <div className="min-h-screen">
      <EmailConfirmationModal />
      <EmailVerificationToast />
      <div
        className="mx-auto grid w-full grid-cols-1 gap-6 px-4 py-8 sm:px-6"
        data-next-url={next}
      >
        <PageHeader
          media={
            <Avatar className="size-10">
              <AvatarImage
                src={profileData?.avatar_url ?? undefined}
                alt={userName}
              />
              <AvatarFallback>
                <NoAvatar fullName={profileData?.full_name ?? userName} />
              </AvatarFallback>
            </Avatar>
          }
          title={<span data-tour-id="home-greeting">Hi, {userName}</span>}
          description="Find open shifts by date, place or organization."
          actions={<HomeHeaderActions isAdmin={admin.isAdmin} />}
        />

        <Suspense fallback={null}>
          <HomeOrganizationLinks userId={user.id} />
        </Suspense>

        <Suspense fallback={null}>
          <PluginFeedSection userId={user.id} />
        </Suspense>

        {/* Render the infinite scroll component */}
        <ProjectsInfiniteScroll />
      </div>
    </div>
  );
}
