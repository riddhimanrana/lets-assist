"use server";
import { safeConsole } from "@/lib/safe-console";

import "server-only";

import { z } from "zod";
import { getAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { checkSuperAdmin } from "./auth";
import { createServerNotification } from "./shared";

export async function getOrganizationsForAdmin() {
  "use server";
  const supabase = getAdminClient();

  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) {
    redirect("/not-found");
  }

  const { data, error } = await supabase
    .from("organizations")
    .select(
      "id, name, username, type, verified, created_at, logo_url, created_by",
    )
    .order("verified", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    safeConsole.error("Error fetching organizations for admin:", error);
    return { error: "Failed to fetch organizations" };
  }

  return { data: data ?? [] };
}

export async function updateOrganizationVerifiedStatus(
  organizationId: string,
  verified: boolean,
) {
  "use server";
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId) return { error: "Unauthorized" };
  if (
    !z.guid().safeParse(organizationId).success ||
    typeof verified !== "boolean"
  )
    return { error: "Invalid organization or verification status." };

  // Only the writer that changed the flag owns the notification. A retry
  // after a lost response reads back the saved state without writing again.
  const service = getAdminClient();
  let write = service
    .from("organizations")
    .update({ verified })
    .eq("id", organizationId);
  write = verified
    ? write.or("verified.eq.false,verified.is.null")
    : write.eq("verified", true);
  const { data: organization, error } = await write
    .select("id,name,username,created_by,verified")
    .maybeSingle();
  const failure = {
    error:
      "Could not confirm verification. Refresh the organization before trying again.",
  };
  if (error) return failure;
  if (!organization) {
    const { data, error: readError } = await service
      .from("organizations")
      .select("verified")
      .eq("id", organizationId)
      .maybeSingle();
    if (readError || !data || Boolean(data.verified) !== verified)
      return failure;
    return { success: true };
  }
  if (organization.id !== organizationId || organization.verified !== verified)
    return failure;

  if (organization.created_by) {
    await createServerNotification(
      organization.created_by,
      verified ? "Organization verified" : "Organization verification removed",
      verified
        ? `Your organization "${organization.name}" is now verified.`
        : `Verification for your organization "${organization.name}" has been removed.`,
      verified ? "success" : "warning",
      `/organization/${organization.username || organizationId}`,
    );
  }

  return { success: true };
}
