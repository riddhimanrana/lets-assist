import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { readPluginDisplaySnapshot } from "@/lib/plugins/plugin-display-preferences";
import { listPlatformPluginSources } from "@/lib/plugins/resolve-platform-surfaces";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { createClient } from "@/lib/supabase/server";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { PluginContentSettings } from "./PluginContentSettings";

export const metadata: Metadata = {
  title: "Organization content",
  description:
    "Manage organization posts and cards on Home and your dashboard.",
};

export default async function PluginContentPage() {
  const { user, error } = await getAuthUser();
  if (error) return <ReadLoadError title="We couldn’t check your account" />;
  if (!user) redirect("/login?redirect=/account/plugins");

  const supabase = await createClient();
  const context = await Promise.all([
    readPluginDisplaySnapshot(supabase, user.id),
    listPlatformPluginSources(user.id),
  ]).catch(() => null);
  if (!context)
    return (
      <ReadLoadError
        title="We couldn’t load your organization content settings"
        description="Your choices haven’t changed. Try again to load your available sections."
      />
    );
  const [preferences, sources] = context;
  return (
    <PluginContentSettings
      key={user.id}
      accountId={user.id}
      preferences={preferences}
      sources={sources}
    />
  );
}
