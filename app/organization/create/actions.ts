"use server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  orgCreationSchema,
  type OrganizationCreationValues,
} from "@/lib/organization/profile-fields";
import {
  isOrganizationEnrollmentPaused,
  ENROLLMENT_PAUSED_MESSAGE,
} from "@/lib/organization/enrollment-admission";
import { safeConsole } from "@/lib/safe-console";

import { preparePublicImage } from "@/lib/storage/public-image";
import {
  replacePublicImage,
  type ImageReferenceCommit,
} from "@/lib/storage/replace-public-image";

import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { customAlphabet } from "nanoid";
import { hasSuperAdminMetadata } from "@/lib/auth/super-admin";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  getActiveOrganizationMembershipRole,
  hasActiveOrganizationAdminMembership,
} from "@/lib/organization/active-membership";
import {
  isReservedOrganizationSlug,
  usernameUnavailableMessage,
} from "@/lib/organization/reserved-slugs";
import { validateOrganizationUsername } from "@/lib/organization/username";

// Generate a random 6-digit code
const generateJoinCode = customAlphabet("0123456789", 6);
const MAX_JOIN_CODE_ATTEMPTS = 5;

function isJoinCodeCollision(
  error: { code?: string; message?: string } | null,
): boolean {
  return Boolean(
    error?.code === "23505" &&
    error.message?.includes("organizations_join_code_unique_idx"),
  );
}

type OrganizationCreationData = Omit<
  OrganizationCreationValues,
  "showMembersPublicly"
> & {
  createdBy: string;
  autoJoinDomain?: string;
  requestId?: string;
  showMembersPublicly?: boolean;
};

const creationReceipt = z.object({
  id: z.uuid(),
  created: z.boolean(),
  hasLogo: z.boolean(),
});

const cannotConfirm =
  "We couldn’t confirm creation. Submit the same details again to check for your organization.";

/**
 * Check if an organization username is available
 */
export async function checkOrgUsername(username: string): Promise<boolean> {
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

  return !data;
}

/** Create the organization and its active administrator atomically.
 * A logo is uploaded only after a confirmed first commit.
 */
export async function createOrganization(data: OrganizationCreationData) {
  if (isOrganizationEnrollmentPaused())
    return { error: ENROLLMENT_PAUSED_MESSAGE };
  const supabase = await createClient();

  // Verify that user is authenticated
  const user = await verifiedActionUser();
  if (!user) {
    return { error: "You must be logged in to create an organization" };
  }

  // Trusted member gating (required regardless of org role)
  const { data: isTrustedMember } = await supabase.rpc("is_trusted_member", {
    p_user: user.id,
  });
  if (isTrustedMember !== true) {
    // If profile flag isn't set, allow if application is accepted
    const { data: tmApp } = await supabase
      .from("trusted_member")
      .select("status")
      .eq("user_id", user.id)
      .maybeSingle();
    if (tmApp?.status !== true) {
      return {
        error:
          "Only Trusted Members can create organizations. Please visit /trusted-member to apply, and once accepted you can create organizations.",
      };
    }
  }

  if (!data || typeof data.username !== "string")
    return { error: "Enter a valid username." };
  if (isReservedOrganizationSlug(data.username))
    return { error: usernameUnavailableMessage(true) };
  if (data.autoJoinDomain) {
    return {
      error:
        "Create the organization first, then complete Let's Assist verification before enabling automatic domain membership",
    };
  }
  if (data.createdBy !== user.id)
    return {
      error: "Your signed-in account changed. Reload before creating a group.",
    };
  const profile = orgCreationSchema.safeParse({
    ...data,
    showMembersPublicly: data.showMembersPublicly ?? false,
  });
  if (!profile.success)
    return {
      error:
        profile.error.issues[0]?.message ?? "Check the organization details.",
    };
  const requestId = data.requestId ?? randomUUID();
  if (!z.uuidv4().safeParse(requestId).success)
    return { error: "Reload the page and submit the form again." };

  const values = profile.data;
  try {
    const admin = getAdminClient({ timeoutMs: 15_000 });
    const provision = () =>
      admin.rpc("create_organization_with_admin", {
        p_actor: user.id,
        p_request_id: requestId,
        p_name: values.name,
        p_username: values.username,
        p_description: values.description,
        p_website: values.website || null,
        p_type: values.type,
        p_join_code: generateJoinCode(),
        p_show_members_publicly: values.showMembersPublicly,
      });
    let created = await provision();
    for (
      let attempt = 1;
      attempt < MAX_JOIN_CODE_ATTEMPTS && isJoinCodeCollision(created.error);
      attempt++
    ) {
      created = await provision();
    }
    if (created.error) {
      const { code, message } = created.error;
      if (code === "23505" && message?.includes("organizations_username_key"))
        return { error: usernameUnavailableMessage(false) };
      if (code === "PT429")
        return {
          error: hasSuperAdminMetadata(user)
            ? "Super admins can create up to two organizations every 14 days."
            : "You can only create one organization every 14 days.",
        };
      if (code === "PT409")
        return {
          error:
            "An earlier submission already created this group. Check your organizations before starting another.",
        };
      if (code === "42501")
        return {
          error: "Check your Trusted Member access and refresh the page.",
        };
      if (code === "23514" || code === "22023")
        return { error: "Check the organization details and try again." };
      return { error: cannotConfirm };
    }

    const receipt = creationReceipt.safeParse(created.data);
    if (!receipt.success) return { error: cannotConfirm };
    const organization = receipt.data;
    let logoUrl: string | null = null;
    let logoWarning: string | undefined;
    if (values.logoUrl && !organization.created && !organization.hasLogo)
      logoWarning =
        "Your organization exists. You can add its logo in settings.";
    if (values.logoUrl && organization.created) {
      try {
        const image = await preparePublicImage(values.logoUrl);
        const replaced = await replacePublicImage({
          actorId: user.id,
          bucket: "organization-logos",
          ownerId: organization.id,
          previousUrl: null,
          image,
          storage: getAdminClient({ timeoutMs: 10_000 }).storage.from(
            "organization-logos",
          ),
          commit: async (url): Promise<ImageReferenceCommit> => {
            const { data: changed, error } = await supabase
              .from("organizations")
              .update({ logo_url: url })
              .eq("id", organization.id)
              .is("logo_url", null)
              .select("id")
              .maybeSingle();
            return error ? "unknown" : changed ? "committed" : "refused";
          },
        });
        if (replaced.success) logoUrl = replaced.url;
        else
          logoWarning =
            "Your organization was created, but its logo update could not be confirmed. Refresh before trying again.";
      } catch {
        logoWarning =
          "Your organization was created without a logo. Choose a valid JPEG, PNG, or WebP in settings.";
      }
    }

    // Revalidate the organization pages
    revalidatePath(`/organization/${data.username}`);
    revalidatePath("/organization");

    return {
      success: true,
      organizationId: organization.id,
      recovered: !organization.created,
      logoUrl,
      logoWarning,
    };
  } catch {
    return { error: cannotConfirm };
  }
}

export async function regenerateJoinCode(organizationId: string) {
  if (isOrganizationEnrollmentPaused())
    return { error: ENROLLMENT_PAUSED_MESSAGE };
  const supabase = await createClient();

  // Verify the user is authenticated and is an admin
  const user = await verifiedActionUser();
  if (!user) {
    return { error: "You must be logged in" };
  }

  // Check if user is an admin of this organization
  const { data: membership } = await supabase
    .from("organization_members")
    .select("role")
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .eq("role", "admin")
    .eq("status", "active")
    .single();

  if (!membership) {
    return { error: "Only admins can regenerate join codes" };
  }

  // Update the organization with a unique new code. Collisions are rare but
  // must not turn an otherwise valid rotation into an ambiguous capability.
  const admin = getAdminClient();
  const rotateJoinCode = async () => {
    if (
      !(await hasActiveOrganizationAdminMembership(
        admin,
        organizationId,
        user.id,
      ))
    ) {
      return { authorized: false as const };
    }

    const result = await admin
      .from("organizations")
      .update({ join_code: generateJoinCode() })
      .eq("id", organizationId)
      .select("join_code")
      .single();
    return { authorized: true as const, ...result };
  };

  let rotateResult = await rotateJoinCode();
  for (
    let attempt = 1;
    attempt < MAX_JOIN_CODE_ATTEMPTS &&
    rotateResult.authorized &&
    isJoinCodeCollision(rotateResult.error);
    attempt += 1
  ) {
    rotateResult = await rotateJoinCode();
  }

  if (!rotateResult.authorized) {
    return { error: "Only admins can regenerate join codes" };
  }
  const { data, error } = rotateResult;

  if (error || !data) {
    safeConsole.error("Error regenerating join code:", error);
    return { error: "Failed to regenerate join code" };
  }

  return { success: true, joinCode: data.join_code };
}

export async function getOrganizationJoinCode(organizationId: string) {
  const supabase = await createClient();
  const user = await verifiedActionUser();
  if (!user) return { error: "You must be logged in" };

  const { data: membership } = await supabase
    .from("organization_members")
    .select("role")
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .in("role", ["admin", "staff"])
    .eq("status", "active")
    .maybeSingle();
  if (!membership) return { error: "You cannot view this join code" };

  const admin = getAdminClient();
  const currentRole = await getActiveOrganizationMembershipRole(
    admin,
    organizationId,
    user.id,
  );
  if (currentRole !== "admin" && currentRole !== "staff") {
    return { error: "You cannot view this join code" };
  }
  const { data: organization, error } = await admin
    .from("organizations")
    .select("join_code")
    .eq("id", organizationId)
    .maybeSingle();
  if (error || !organization) return { error: "Unable to load join code" };

  return { joinCode: organization.join_code };
}
