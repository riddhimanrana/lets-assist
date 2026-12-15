import { redirect } from "next/navigation";
import { PlatformRatingPrompt } from "@/components/feedback/PlatformRatingPrompt";
import { getPlatformRatingPromptState } from "@/lib/feedback/platform-prompt";
import type { Metadata } from "next";
import { resolvePlatformDashboardCards } from "@/lib/plugins/resolve-platform-surfaces";
import { isRetryableSupabaseAuthError } from "@/lib/supabase/auth-errors";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { loadVolunteerDashboardData } from "./_components/dashboard-data";
import { VolunteerDashboardView } from "./_components/VolunteerDashboardView";

export const metadata: Metadata = {
  title: "Volunteer Dashboard",
  description: "Track your volunteering progress and achievements",
};

export default async function VolunteerDashboard() {
  const { user, error } = await getAuthUser();
  if (isRetryableSupabaseAuthError(error))
    throw new Error("Account verification is temporarily unavailable.");
  if (error || !user) redirect("/login?redirect=/dashboard");
  const [data, pluginCards, showRatingPrompt] = await Promise.all([
    loadVolunteerDashboardData(user),
    resolvePlatformDashboardCards(user.id),
    getPlatformRatingPromptState(user.id, {
      contextKind: "volunteer_hours",
      contextId: user.id,
    }),
  ]);
  return (
    <VolunteerDashboardView
      {...data}
      pluginCards={pluginCards}
      ratingPrompt={
        showRatingPrompt ? (
          <PlatformRatingPrompt
            key={user.id}
            show
            userId={user.id}
            contextKind="volunteer_hours"
            contextId={user.id}
          />
        ) : null
      }
    />
  );
}
