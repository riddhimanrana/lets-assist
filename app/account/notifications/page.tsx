import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { createClient } from "@/lib/supabase/server";
import { readAccountMemberships } from "@/lib/organization/account-memberships";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { PageHeader } from "@/components/layout/PageHeader";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { loadPreferences } from "./preference-store";
import { NotificationSettings } from "./NotificationSettings";

export const metadata: Metadata = {
  title: "Notification settings",
  description: "Manage your notification preferences",
};

export default async function NotificationsPage() {
  const { user, error } = await getAuthUser();
  if (error) return <ReadLoadError title="We couldn’t check your account" />;
  if (!user) redirect("/login?redirect=/account/notifications");
  const client = await createClient();
  const [preferences, groups] = await Promise.allSettled([
    loadPreferences(client, user.id),
    readAccountMemberships(client, user.id),
  ]);
  return (
    <>
      <PageHeader
        title="Notifications"
        description="Choose your email and in-app updates."
      />
      {preferences.status === "fulfilled" ? (
        <NotificationSettings
          key={user.id}
          accountId={user.id}
          initial={preferences.value}
        />
      ) : (
        <ReadLoadError
          title="Could not load your settings"
          description="Your preferences haven’t changed. Try again to load them."
        />
      )}
      <SettingsSection
        title="Event announcements"
        description="Manage each group’s invitations separately. You’ll also need Email updates and Project updates turned on to receive these emails."
      >
        {groups.status === "rejected" ? (
          <ReadLoadError title="We couldn’t load your organizations" />
        ) : groups.value.length > 0 ? (
          <div className="max-h-80 divide-y overflow-y-auto">
            {groups.value.map(({ organizationId, name, handle }) => (
              <Link
                key={organizationId}
                className="hover:bg-muted focus-visible:ring-ring flex items-center justify-between gap-3 rounded-md px-2 py-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset"
                prefetch={false}
                href={`/organization/${encodeURIComponent(handle)}/email-preferences`}
              >
                <span className="[overflow-wrap:anywhere]">
                  {name}
                  <span className="sr-only"> event emails</span>
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="text-muted-foreground size-4 shrink-0"
                />
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            You haven’t joined any organizations yet.
          </p>
        )}
        <p className="text-muted-foreground text-sm">
          For other groups, find their event email settings on their{" "}
          <Link
            href="/organization"
            className="text-primary underline underline-offset-4"
          >
            organization page
          </Link>
          .
        </p>
      </SettingsSection>
    </>
  );
}
