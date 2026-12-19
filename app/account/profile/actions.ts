"use server";
import { safeConsole } from "@/lib/safe-console";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { initialOnboardingSchema } from "@/schemas/onboarding-schema";
import { preparePublicImage } from "@/lib/storage/public-image";
import {
  replacePublicImage,
  type ImageReferenceCommit,
} from "@/lib/storage/replace-public-image";

import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { checkOffensiveLanguage } from "@/utils/moderation-helpers";
import { ProfileVisibility } from "@/types";
import { checkUsernameAvailability } from "@/components/onboarding/onboarding-actions";

const profileInfoSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(3, "Full name must be at least 3 characters")
    .max(64, "Full name cannot exceed 64 characters")
    .optional(),
  username: initialOnboardingSchema.shape.username.optional(),
});
const onboardingSchema = profileInfoSchema.extend({
  avatarUrl: z.string().nullable().optional(),
  phoneNumber: z.string().optional(),
});

export type OnboardingValues = z.infer<typeof onboardingSchema>;
export type ProfileInfoValues = z.infer<typeof profileInfoSchema>;

// The signup trigger creates the row. Replaying Auth metadata during an edit
// can overwrite a customized handle, name or primary email.
async function profileAccount() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  return { supabase, user: error ? null : user };
}

export async function updateProfileInfo(formData: FormData) {
  const fullName = formData.get("fullName");
  const username = formData.get("username");
  if (
    (fullName !== null && typeof fullName !== "string") ||
    (username !== null && typeof username !== "string")
  )
    return { error: { server: ["Check your profile details."] } };
  return updateNameAndUsername(fullName || undefined, username || undefined);
}

export async function completeOnboarding(formData: FormData) {
  const { supabase, user } = await profileAccount();
  if (!user) {
    return { error: { server: ["Not authenticated"] } };
  }

  const userId = user.id;
  const expected = formData.get("accountId");
  if (expected !== null && expected !== userId)
    return {
      error: { server: ["Your account changed. Reload your profile."] },
    };

  // Get form values, ensuring undefined for missing fields
  const fullName = formData.get("fullName")?.toString() || undefined;
  const username = formData.get("username")?.toString() || undefined;

  // Only process avatarUrl if it's explicitly included in the form
  const avatarUrlValue = formData.get("avatarUrl");
  const avatarUrl =
    avatarUrlValue !== null ? avatarUrlValue.toString() || null : undefined;

  const validatedFields = onboardingSchema.safeParse({
    fullName,
    username,
    avatarUrl,
  });

  if (!validatedFields.success) {
    return { error: validatedFields.error.flatten().fieldErrors };
  }

  const {
    fullName: validFullName,
    username: validUsername,
    avatarUrl: validAvatarUrl,
  } = validatedFields.data;

  if (validUsername) {
    const normalizedUsername = validUsername.trim().toLowerCase();

    const profanity = await checkOffensiveLanguage(normalizedUsername);
    if (profanity.isProfane) {
      return {
        error: { username: [profanity.error || "Inappropriate language"] },
      };
    }

    // Check for uniqueness
    const uniquenessCheck = await checkUsernameUnique(normalizedUsername);
    if (!uniquenessCheck.available) {
      return { error: { username: ["This username is already taken"] } };
    }
  }

  // Create an update object with only provided fields
  const updateFields: {
    full_name?: string;
    username?: string;
    avatar_url?: string | null;
    updated_at?: string;
  } = {};

  if (validFullName !== undefined) updateFields.full_name = validFullName;
  if (validUsername !== undefined)
    updateFields.username = validUsername.trim().toLowerCase();

  let metadataAvatarUrl: string | null | undefined;
  let profileUpdated = false;
  let cleanupPending = false;
  updateFields.updated_at = new Date().toISOString();

  if (avatarUrlValue !== null && validAvatarUrl !== undefined) {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("avatar_url")
      .eq("id", userId)
      .single();
    if (profileError || !profile)
      return {
        error: { server: ["Unable to read the current profile image"] },
      };
    const previousUrl: string | null = profile.avatar_url ?? null;
    metadataAvatarUrl = previousUrl;
    if (validAvatarUrl !== previousUrl) {
      let image: Buffer | null = null;
      if (validAvatarUrl) {
        try {
          image = await preparePublicImage(validAvatarUrl);
        } catch (error) {
          return {
            error: {
              avatarUrl: [
                error instanceof Error ? error.message : "Invalid image",
              ],
            },
          };
        }
      }
      const replaced = await replacePublicImage({
        actorId: userId,
        bucket: "avatars",
        ownerId: userId,
        previousUrl,
        image,
        storage: getAdminClient({ timeoutMs: 10_000 }).storage.from("avatars"),
        commit: async (url): Promise<ImageReferenceCommit> => {
          let query = supabase
            .from("profiles")
            .update({ ...updateFields, avatar_url: url })
            .eq("id", userId);
          query =
            previousUrl === null
              ? query.is("avatar_url", null)
              : query.eq("avatar_url", previousUrl);
          const { data: changed, error } = await query
            .select("id")
            .maybeSingle();
          return error ? "unknown" : changed ? "committed" : "refused";
        },
      });
      if (!replaced.success) return { error: { avatarUrl: [replaced.error] } };
      profileUpdated = true;
      metadataAvatarUrl = replaced.url;
      cleanupPending = replaced.cleanupPending;
    }
  }

  if (!profileUpdated) {
    const { data: changed, error: updateError } = await supabase
      .from("profiles")
      .update(updateFields)
      .eq("id", userId)
      .select("id")
      .maybeSingle();
    if (updateError || changed?.id !== userId)
      return { error: { server: ["Failed to update profile"] } };
  }

  if (metadataAvatarUrl !== undefined) {
    const metadataPayload = { avatar_url: metadataAvatarUrl };

    const { error: metadataError } = await supabase.auth.updateUser({
      data: metadataPayload,
    });

    if (metadataError) {
      safeConsole.error(
        "Failed to sync avatar to auth metadata",
        metadataError,
      );
      return {
        success: true,
        metadataPending: true,
        avatarUrl: metadataAvatarUrl,
      };
    }
  }
  return {
    success: true,
    avatarUrl: metadataAvatarUrl,
    ...(cleanupPending ? { cleanupPending: true } : {}),
  };
}

export async function checkUsernameUnique(username: string) {
  return checkUsernameAvailability(username);
}

export async function removeProfilePicture(accountId?: string) {
  const formData = new FormData();
  formData.set("avatarUrl", "");
  if (accountId !== undefined) formData.set("accountId", accountId);
  return completeOnboarding(formData);
}

const detailPatch = profileInfoSchema.extend({
  phoneNumber: z
    .string()
    .regex(/^\d{10}$/, "Phone number must be exactly 10 digits")
    .nullable()
    .optional(),
});

export async function updateNameAndUsername(
  fullName?: string,
  username?: string,
  phoneNumber?: string | null,
  accountId?: string,
) {
  const { supabase, user } = await profileAccount();
  if (!user || (accountId !== undefined && accountId !== user.id))
    return { error: { server: ["Sign in again to edit this profile."] } };
  const parsed = detailPatch.safeParse({ fullName, username, phoneNumber });
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };
  const details = parsed.data;
  const patch: {
    full_name?: string;
    username?: string;
    phone?: string | null;
  } = {};
  if (details.fullName !== undefined) patch.full_name = details.fullName;
  if (details.username !== undefined) {
    const moderation = await checkOffensiveLanguage(details.username);
    if (moderation.isProfane)
      return { error: { username: ["Please choose a different username."] } };
    patch.username = details.username;
  }
  if (details.phoneNumber !== undefined) patch.phone = details.phoneNumber;
  if (!Object.keys(patch).length)
    return { error: { server: ["Enter a change before saving."] } };
  const { data, error } = await supabase
    .from("profiles")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", user.id)
    .select("id,username")
    .maybeSingle();
  if (
    error?.code === "23505" &&
    patch.username &&
    error.message.includes("profiles_username_key")
  ) {
    return { error: { username: ["This username is already taken."] } };
  }
  if (error || data?.id !== user.id)
    return {
      error: {
        server: [
          "Your changes couldn’t be confirmed. Check your profile and try again.",
        ],
      },
    };
  if (data.username)
    revalidatePath(`/profile/${encodeURIComponent(data.username)}`);
  return { success: true };
}

type ExpectedVisibility = {
  accountId: string;
  visibility: ProfileVisibility | null;
};
export async function updateProfileVisibility(
  visibility: ProfileVisibility,
  expected?: ExpectedVisibility,
) {
  if (
    visibility !== "public" &&
    visibility !== "private" &&
    visibility !== "organization_only"
  )
    return { error: { visibility: ["Invalid visibility setting"] } };
  const { supabase, user } = await profileAccount();
  if (!user || (expected !== undefined && expected?.accountId !== user.id))
    return {
      error: { server: ["Sign in again to edit your privacy settings."] },
    };
  const account = supabase.from("profiles");
  const update = account
    .update({
      profile_visibility: visibility,
      updated_at: new Date().toISOString(),
    })
    .eq("id", user.id);
  if (expected) {
    if (expected.visibility === null) update.is("profile_visibility", null);
    else update.eq("profile_visibility", expected.visibility);
  }
  const { data, error } = await update
    .select("id,username,profile_visibility")
    .maybeSingle();
  const current =
    data || error
      ? { data, error }
      : await supabase
          .from("profiles")
          .select("id,username,profile_visibility")
          .eq("id", user.id)
          .maybeSingle();
  if (
    current.error ||
    current.data?.id !== user.id ||
    current.data.profile_visibility !== visibility
  ) {
    return {
      error: {
        server: [
          "Visibility couldn’t be confirmed. Reload your profile before trying again.",
        ],
      },
    };
  }
  if (current.data.username)
    revalidatePath(`/profile/${encodeURIComponent(current.data.username)}`);
  return { success: true, visibility, canChangeVisibility: true };
}
