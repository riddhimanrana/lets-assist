"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { createClient } from "@/lib/supabase/server";

const choice = z.strictObject({
  accountId: z.guid(),
  membershipId: z.guid(),
  organizationId: z.guid(),
  listed: z.boolean(),
});
const uncertain = {
  error:
    "We couldn’t confirm your listing. Reload your profile before trying again.",
};

export async function setMembershipListing(
  input: z.infer<typeof choice>,
): Promise<{ success: true; listed: boolean } | { error: string }> {
  const parsed = choice.safeParse(input);
  if (!parsed.success)
    return { error: "Check the organization and try again." };
  try {
    const { user, error } = await getAuthUser({ sensitive: true });
    const { accountId, membershipId, organizationId, listed } = parsed.data;
    if (error || !user || user.id !== accountId)
      return { error: "Your account changed. Reload your profile." };
    const client = await createClient();
    const [group, profile] = await Promise.all([
      client
        .from("organization_public_read_model")
        .select("id,username,show_members_publicly")
        .eq("id", organizationId)
        .maybeSingle(),
      client
        .from("profiles")
        .select("username")
        .eq("id", user.id)
        .maybeSingle(),
    ]);
    if (group.error || !group.data || profile.error || !profile.data)
      return uncertain;
    if (listed && group.data.show_members_publicly !== true)
      return { error: "This organization’s public directory is closed." };
    // Ordinary members cannot edit the membership relation directly. Scope
    // the only writable field to the exact active, non-managed membership
    // of this authenticated user. A membership recreated after removal
    // cannot inherit an old tab’s consent.
    const { data, error: writeError } = await getAdminClient()
      .from("organization_members")
      .update({ public_listing_enabled: listed })
      .eq("id", membershipId)
      .eq("organization_id", organizationId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .or("is_visible.is.null,is_visible.eq.true")
      .select("id,public_listing_enabled")
      .maybeSingle();
    if (
      writeError ||
      data?.id !== membershipId ||
      data?.public_listing_enabled !== listed
    )
      return uncertain;
    revalidatePath("/organization");
    revalidatePath("/organization/" + organizationId);
    if (group.data.username)
      revalidatePath(
        "/organization/" + encodeURIComponent(group.data.username),
      );
    if (profile.data.username)
      revalidatePath("/profile/" + encodeURIComponent(profile.data.username));
    revalidatePath("/account/profile");
    return { success: true, listed };
  } catch {
    return uncertain;
  }
}
