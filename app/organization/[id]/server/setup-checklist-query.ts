import "server-only";

import { getPlatformPlugin } from "@/lib/plugins/platform-registry";
import { safeConsole } from "@/lib/safe-console";
import { createClient } from "@/lib/supabase/server";

// The caller has checked active admin membership. Use the plugins already
// resolved for that viewer. An enabled flag alone can refer to an expired,
// incompatible or unavailable installation.
export async function readOrganizationSetupState(
  organizationId: string,
  hasEnabledPlugin: boolean,
) {
  const supabase = await createClient();
  const [organization, access] = await Promise.all([
    supabase
      .from("organizations")
      .select("setup_checklist_dismissed_at")
      .eq("id", organizationId)
      .maybeSingle<{ setup_checklist_dismissed_at: string | null }>(),
    hasEnabledPlugin
      ? null
      : supabase
          .from("organization_plugin_access")
          .select("plugin_key")
          .eq("organization_id", organizationId)
          .eq("is_active", true)
          .eq("entitlement_active", true),
  ]);

  if (!organization.data || organization.error || access?.error) {
    safeConsole.error(
      "Failed to read organization setup progress",
      organization.error?.code ?? access?.error?.code,
    );
    return null;
  }

  return {
    dismissedAt: organization.data.setup_checklist_dismissed_at,
    hasEnabledPlugin,
    hasPluginAvailable:
      hasEnabledPlugin ||
      Boolean(
        access?.data?.some(({ plugin_key }) => getPlatformPlugin(plugin_key)),
      ),
  };
}
