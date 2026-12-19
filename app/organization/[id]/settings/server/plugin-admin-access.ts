import "server-only";

import { revalidatePath } from "next/cache";
import { getAdminClient } from "@/lib/supabase/admin";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { isEntitlementActive } from "@/lib/plugins/organization-plugin-access";
import { isOrganizationAdminForSettings } from "./plugin-shared";

type AdminClient = ReturnType<typeof getAdminClient>;

export async function requirePluginAdmin(organizationId: string) {
  const user = await verifiedActionUser();
  if (!user) {
    return { success: false, error: "Sign in to manage plugins." } as const;
  }
  const adminSupabase = getAdminClient();
  if (
    !(await isOrganizationAdminForSettings(
      organizationId,
      user.id,
      adminSupabase,
    ))
  ) {
    return {
      success: false,
      error: "Only organization admins can manage plugins.",
    } as const;
  }
  return { success: true, user, adminSupabase } as const;
}

/** A preflight for the settings form. The leased transition still rechecks
 * the grant, install, actor and release when it commits the change. */
export async function pluginGrantError(
  client: AdminClient,
  organizationId: string,
  pluginKey: string,
  visibility: "private" | "global",
  removal?: "disable" | "uninstall",
): Promise<string | null> {
  if (visibility === "global" && !removal) return null;
  const { data, error } = await client
    .from("organization_plugin_entitlements")
    .select("is_forced, status, starts_at, ends_at")
    .eq("organization_id", organizationId)
    .eq("plugin_key", pluginKey)
    .maybeSingle();

  if (error)
    return "Could not check this organization's plugin access. Try again.";
  if (removal && data?.is_forced) {
    return removal === "disable"
      ? "This plugin is managed by platform administrators and cannot be disabled."
      : "This plugin is managed by platform administrators and cannot be uninstalled.";
  }
  if (visibility !== "global" && (!data || !isEntitlementActive(data))) {
    return "Private plugins require an active entitlement. Contact support for assistance.";
  }
  return null;
}

export async function refreshPluginPages(
  client: AdminClient,
  organizationId: string,
) {
  const { data } = await client
    .from("organizations")
    .select("username")
    .eq("id", organizationId)
    .maybeSingle();

  for (const slug of new Set([organizationId, data?.username])) {
    if (!slug) continue;
    const path = `/organization/${encodeURIComponent(slug)}`;
    revalidatePath(path);
    revalidatePath(`${path}/settings`);
  }
}
