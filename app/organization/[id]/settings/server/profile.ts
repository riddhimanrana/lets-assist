"use server";
import {
  isOrganizationEnrollmentPaused,
  ENROLLMENT_PAUSED_MESSAGE,
} from "@/lib/organization/enrollment-admission";
import { safeConsole } from "@/lib/safe-console";

import "server-only";
import * as z from "zod";
import {
  ownedPublicImagePath,
  preparePublicImage,
} from "@/lib/storage/public-image";
import { reservePublicImageCleanup } from "@/lib/storage/public-image-lifecycle";
import {
  replacePublicImage,
  type ImageReferenceCommit,
} from "@/lib/storage/replace-public-image";

import { createClient } from "@/lib/supabase/server";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { getAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { validateOrganizationAutojoinDomain } from "@/lib/organization/domain-policy";
import {
  isReservedOrganizationSlug,
  usernameUnavailableMessage,
} from "@/lib/organization/reserved-slugs";
import { orgUpdateSchema } from "@/lib/organization/profile-fields";
import { validateOrganizationUsername } from "@/lib/organization/username";
import { hasActiveOrganizationAdminMembership } from "@/lib/organization/active-membership";

type OrganizationUpdateData =
  | { id: string; visibilityOnly: true; showMembersPublicly: boolean }
  | {
      visibilityOnly?: false;
      id: string;
      name: string;
      username: string;
      description: string | undefined;
      website: string | undefined;
      type: "nonprofit" | "school" | "company" | "government" | "other";
      logoUrl: string | null | undefined;
      autoJoinDomain?: string | null;
      showMembersPublicly?: boolean;
    };

/**
 * Check if an organization username is available (excluding the current org's username)
 */
export async function checkUsernameAvailability(
  username: string,
): Promise<boolean> {
  "use server";
  if (typeof username !== "string" || isReservedOrganizationSlug(username)) {
    return false;
  }

  if (!validateOrganizationUsername(username).ok) return false;

  const supabase = await createClient();

  const { data, error } = await supabase
    .from("organizations")
    .select("username")
    .eq("username", username)
    .maybeSingle();

  if (error) throw new Error("Could not check address availability.");

  return !data; // If data is null, username is available
}

/**
 * Update an organization's details
 */
export async function updateOrganization(data: OrganizationUpdateData) {
  "use server";
  const supabase = await createClient();

  // Verify that user is authenticated using getClaims() for better performance
  const user = await verifiedActionUser();
  if (!user) {
    return { error: "You must be logged in to update an organization" };
  }

  // Verify the user is an admin of the organization
  const { data: membership } = await supabase
    .from("organization_members")
    .select("role,status")
    .eq("organization_id", data.id)
    .eq("user_id", user.id)
    .eq("role", "admin")
    .eq("status", "active")
    .single();

  if (!membership) {
    return { error: "Only admins can update organization details" };
  }

  // Get the current organization data
  const admin = getAdminClient();
  if (!(await hasActiveOrganizationAdminMembership(admin, data.id, user.id))) {
    return { error: "Only admins can update organization details" };
  }
  const { data: currentOrg, error: orgError } = await admin
    .from("organizations")
    .select("username, logo_url, verified, auto_join_domain")
    .eq("id", data.id)
    .single();

  if (orgError || !currentOrg) {
    safeConsole.error("Error fetching organization:", orgError);
    return { error: "Organization not found" };
  }

  if (data.visibilityOnly === true) {
    if (typeof data.showMembersPublicly !== "boolean")
      return { error: "Choose whether visitors can see the member list." };
    if (!(await hasActiveOrganizationAdminMembership(admin, data.id, user.id)))
      return { error: "Only admins can update organization details" };
    const { data: changed, error } = await supabase
      .from("organizations")
      .update({ show_members_publicly: data.showMembersPublicly })
      .eq("id", data.id)
      .select("id")
      .maybeSingle();
    if (error || !changed)
      return {
        error:
          "Couldn’t confirm member visibility. Refresh before trying again.",
      };
    revalidatePath("/organization/" + currentOrg.username);
    revalidatePath("/organization/" + data.id);
    revalidatePath("/organization");
    return { success: true };
  }
  if (typeof data.username !== "string")
    return { error: "Enter a valid username." };
  if (
    data.username !== currentOrg.username &&
    isReservedOrganizationSlug(data.username)
  ) {
    return { error: usernameUnavailableMessage(true) };
  }

  if (data.username !== currentOrg.username) {
    const usernameValidation = validateOrganizationUsername(data.username);
    if (!usernameValidation.ok) {
      return { error: usernameValidation.error };
    }
  }

  const parsed = orgUpdateSchema
    .omit({ username: true, logoUrl: true })
    .safeParse(data);
  if (!parsed.success)
    return {
      error:
        parsed.error.issues[0]?.message ?? "Check the organization details.",
    };
  try {
    let cleanupPending = false;

    if (data.autoJoinDomain) {
      const domainResult = validateOrganizationAutojoinDomain(
        data.autoJoinDomain,
      );
      if (!domainResult.ok) {
        return {
          error:
            domainResult.reason === "public_provider"
              ? "Public email providers cannot be used for automatic organization membership"
              : "Enter a valid organization-owned email domain",
        };
      }

      if (domainResult.domain !== currentOrg.auto_join_domain) {
        return {
          error: isOrganizationEnrollmentPaused()
            ? ENROLLMENT_PAUSED_MESSAGE
            : "Contact Let's Assist support to verify or change an automatic-membership domain",
        };
      }
    } else if (
      data.autoJoinDomain !== undefined &&
      currentOrg.auto_join_domain
    ) {
      return {
        error: isOrganizationEnrollmentPaused()
          ? ENROLLMENT_PAUSED_MESSAGE
          : "Contact Let's Assist support to disable a verified automatic-membership domain",
      };
    }

    const fields = {
      name: parsed.data.name,
      username: data.username,
      description: parsed.data.description || null,
      website: parsed.data.website || null,
      type: parsed.data.type,
      ...(parsed.data.showMembersPublicly === undefined
        ? {}
        : { show_members_publicly: parsed.data.showMembersPublicly }),
    };
    const commit = async (
      url: string | null,
    ): Promise<ImageReferenceCommit> => {
      if (
        !(await hasActiveOrganizationAdminMembership(admin, data.id, user.id))
      )
        return "refused";
      let query = supabase
        .from("organizations")
        .update({ ...fields, logo_url: url })
        .eq("id", data.id);
      query =
        currentOrg.logo_url === null
          ? query.is("logo_url", null)
          : query.eq("logo_url", currentOrg.logo_url);
      const { data: changed, error } = await query.select("id").maybeSingle();
      return error ? "unknown" : changed ? "committed" : "refused";
    };
    if (data.logoUrl !== undefined && data.logoUrl !== currentOrg.logo_url) {
      const image = data.logoUrl
        ? await preparePublicImage(data.logoUrl)
        : null;
      const replaced = await replacePublicImage({
        actorId: user.id,
        bucket: "organization-logos",
        ownerId: data.id,
        previousUrl: currentOrg.logo_url,
        image,
        storage: getAdminClient({ timeoutMs: 10_000 }).storage.from(
          "organization-logos",
        ),
        commit,
      });
      if (!replaced.success) return { error: replaced.error };
      cleanupPending = replaced.cleanupPending;
    } else {
      if (
        !(await hasActiveOrganizationAdminMembership(admin, data.id, user.id))
      ) {
        return { error: "Only admins can update organization details" };
      }
      const { data: changed, error } = await supabase
        .from("organizations")
        .update(fields)
        .eq("id", data.id)
        .select("id")
        .maybeSingle();
      if (
        error?.code === "23505" &&
        error.message?.includes("organizations_username_key")
      )
        return { error: usernameUnavailableMessage(false) };
      if (error || !changed)
        return {
          error:
            "The organization update could not be confirmed. Refresh before trying again.",
        };
    }

    // Revalidate paths
    revalidatePath("/organization/" + data.id);
    revalidatePath(`/organization/${currentOrg.username}`);
    revalidatePath(`/organization/${data.username}`);
    revalidatePath("/organization");

    return {
      success: true,
      ...(cleanupPending ? { cleanupPending: true } : {}),
    };
  } catch (error) {
    safeConsole.error("Error updating organization:", error);
    return {
      error:
        error instanceof Error
          ? error.message
          : "Failed to update organization",
    };
  }
}

/**
 * Delete an organization permanently
 */
export async function deleteOrganization(organizationId: string) {
  "use server";
  if (isOrganizationEnrollmentPaused())
    return { error: ENROLLMENT_PAUSED_MESSAGE };
  const supabase = await createClient();

  // Verify that user is authenticated using getClaims() for better performance
  const user = await verifiedActionUser();
  if (!user) {
    return { error: "You must be logged in to delete an organization" };
  }

  // Verify the user is an admin of the organization
  const { data: membership } = await supabase
    .from("organization_members")
    .select("role,status")
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .eq("role", "admin")
    .eq("status", "active")
    .single();

  if (!membership) {
    return { error: "Only admins can delete organizations" };
  }

  try {
    // Retain the deterministic cleanup path, but do not touch storage until the
    // RLS-scoped database delete proves that this exact organization is gone.
    const { data: organization, error: organizationError } = await supabase
      .from("organizations")
      .select("logo_url")
      .eq("id", organizationId)
      .single();

    if (organizationError || !organization) {
      return { error: "Organization not found" };
    }

    const logoPath = ownedPublicImagePath(
      organization.logo_url,
      supabase.storage.from("organization-logos").getPublicUrl("").data
        .publicUrl,
      "organization-logos",
      organizationId,
    );
    await reservePublicImageCleanup({
      actorId: user.id,
      bucket: "organization-logos",
      ownerId: organizationId,
      previousUrl: organization.logo_url,
      previousPath: logoPath,
      candidatePath: null,
    });

    const { data: deletedOrganization, error: deleteError } = await supabase
      .from("organizations")
      .delete()
      .eq("id", organizationId)
      .select("id")
      .maybeSingle();

    if (deleteError) {
      safeConsole.error(
        "Error deleting organization from database:",
        deleteError,
      );
      throw deleteError;
    }

    if (!deletedOrganization || deletedOrganization.id !== organizationId) {
      throw new Error("Failed to delete organization");
    }

    // Revalidate paths
    revalidatePath("/organization");

    return { success: true, cleanupPending: Boolean(logoPath) };
  } catch (error) {
    safeConsole.error("Error deleting organization:", error);
    return {
      error:
        error instanceof Error
          ? error.message
          : "Failed to delete organization",
    };
  }
}

const staffLinkReceipt = z.object({
  success: z.literal(true),
  state: z.enum(["none", "expired", "active", "inactive"]),
  version: z.string().min(1).max(192),
  token: z.uuid().nullable(),
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
  createdAt: z.iso.datetime({ offset: true }).nullable(),
});

type LinkResult =
  | (z.infer<typeof staffLinkReceipt> & {
      hasToken: boolean;
      isExpired: boolean;
      error?: undefined;
    })
  | { error: string; success?: undefined };

async function staffLinkOperation(
  organizationId: string,
  operation: "get" | "generate" | "replace" | "revoke",
  version?: string,
  expiresInDays = 30,
): Promise<LinkResult> {
  if (operation !== "get" && isOrganizationEnrollmentPaused())
    return { error: ENROLLMENT_PAUSED_MESSAGE };
  try {
    const user = await verifiedActionUser();
    if (!user) return { error: "Sign in again to manage staff invite links." };
    const admin = getAdminClient();
    if (
      !(await hasActiveOrganizationAdminMembership(
        admin,
        organizationId,
        user.id,
      ))
    ) {
      return {
        error:
          operation === "generate"
            ? "Only admins can generate staff invite links"
            : "An active administrator account is required to manage staff links.",
      };
    }
    if (
      operation !== "get" &&
      (typeof version !== "string" || !version || version.length > 192)
    )
      return { error: "Review the latest staff link before changing it." };
    if (
      !Number.isSafeInteger(expiresInDays) ||
      expiresInDays < 1 ||
      expiresInDays > 365
    )
      return { error: "Choose an expiration between 1 and 365 days." };

    const { data, error } = await admin.rpc(
      "review_organization_staff_invite",
      {
        p_actor: user.id,
        p_organization: organizationId,
        p_operation: operation,
        p_version: version ?? null,
        p_expires_days: expiresInDays,
      },
    );
    if (error?.code === "P0002")
      return {
        error:
          "The organization or staff link changed. Check the latest link before trying again.",
      };
    const parsed = staffLinkReceipt.safeParse(data);
    if (
      error ||
      !parsed.success ||
      (parsed.data.state === "active"
        ? !parsed.data.token || !parsed.data.expiresAt
        : parsed.data.token !== null) ||
      (operation === "revoke" && parsed.data.state !== "none") ||
      ((operation === "generate" || operation === "replace") &&
        parsed.data.state !== "active")
    ) {
      safeConsole.error("Staff link operation could not be confirmed.", {
        operation,
        code: error?.code,
      });
      return {
        error:
          "We couldn't confirm the current staff link. Check its status before trying again.",
      };
    }
    if (operation !== "get")
      revalidatePath(`/organization/${organizationId}/settings`);
    return {
      ...parsed.data,
      hasToken: parsed.data.state === "active",
      isExpired: parsed.data.state === "expired",
    };
  } catch {
    return {
      error:
        "We couldn't confirm the current staff link. Check its status before trying again.",
    };
  }
}

export async function generateStaffLink(
  organizationId: string,
  expiresInDays = 30,
  version?: string,
  replace = false,
) {
  return staffLinkOperation(
    organizationId,
    replace ? "replace" : "generate",
    version,
    expiresInDays,
  );
}

export async function revokeStaffLink(
  organizationId: string,
  version?: string,
) {
  return staffLinkOperation(organizationId, "revoke", version);
}

export async function getStaffLinkDetails(organizationId: string) {
  return staffLinkOperation(organizationId, "get");
}
