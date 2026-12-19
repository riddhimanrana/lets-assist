"use server";
import { safeConsole } from "@/lib/safe-console";

import { z } from "zod";
import { initialOnboardingSchema as onboardingForm } from "@/schemas/onboarding-schema";
import { createClient } from "@/lib/supabase/server";
import { checkOffensiveLanguage } from "@/utils/moderation-helpers";

type ServerSupabaseClient = Awaited<ReturnType<typeof createClient>>;

async function updateUserMetadataAndRefreshSession(
  supabase: ServerSupabaseClient,
  existingMetadata: Record<string, unknown> | null | undefined,
  metadataPatch: Record<string, unknown>,
  context: string,
): Promise<{ error?: string }> {
  const { error: authError } = await supabase.auth.updateUser({
    data: {
      ...(existingMetadata ?? {}),
      ...metadataPatch,
    },
  });

  if (authError) {
    safeConsole.error(
      "Application diagnostic from components/onboarding/onboarding-actions",
      `Error updating user metadata during ${context}:`,
      authError,
    );
    return { error: "Failed to update user metadata" };
  }

  const { error: refreshError } = await supabase.auth.refreshSession();

  if (refreshError) {
    safeConsole.error(
      "Application diagnostic from components/onboarding/onboarding-actions",
      `Error refreshing session during ${context}:`,
      refreshError,
    );
  }

  return {};
}

// Schema for initial onboarding (username + phone only)
const initialOnboardingSchema = z.object({
  username: onboardingForm.shape.username,
  phoneNumber: z.preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
    z
      .string()
      .regex(/^\d{10}$/, "Enter a 10-digit phone number")
      .optional(),
  ),
});

export type InitialOnboardingValues = z.infer<typeof initialOnboardingSchema>;

export async function checkUsernameAvailability(
  username: string,
): Promise<{ available: boolean; error?: string }> {
  try {
    const parsed = initialOnboardingSchema.shape.username.safeParse(username);
    if (!parsed.success) {
      return {
        available: false,
        error: "Use 3 to 32 letters, numbers, underscores, dots or hyphens.",
      };
    }
    const normalizedUsername = parsed.data;
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    // 1. Profanity check
    const profanityResult = await checkOffensiveLanguage(normalizedUsername);
    if (profanityResult.isProfane) {
      return {
        available: false,
        error:
          profanityResult.error ||
          "This username contains inappropriate language",
      };
    }

    // 2. Uniqueness check
    const { data: existingUser, error } = await supabase
      .from("profiles")
      .select("id,username")
      .eq("username", normalizedUsername)
      .maybeSingle();

    if (error) {
      safeConsole.error("Error checking username:", error);
      return {
        available: false,
        error: "Couldn’t check this username. Try again.",
      };
    }

    // If the matching username belongs to the current user, it is still available.
    if (
      existingUser &&
      user &&
      "id" in existingUser &&
      existingUser.id === user.id
    ) {
      return { available: true };
    }

    return { available: !existingUser };
  } catch (e) {
    safeConsole.error("Unexpected error checking username:", e);
    return {
      available: false,
      error: "An unexpected error occurred while checking username",
    };
  }
}

export async function completeInitialOnboarding(
  username: string,
  phoneNumber?: string,
): Promise<{ success?: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "User not authenticated" };
  }

  // Validate input
  const validatedFields = initialOnboardingSchema.safeParse({
    username,
    phoneNumber,
  });

  if (!validatedFields.success) {
    return {
      error: "Invalid input: " + validatedFields.error.issues[0].message,
    };
  }

  const { username: validUsername, phoneNumber: validPhoneNumber } =
    validatedFields.data;

  try {
    // Check if username is unique
    const { available, error: uniqueError } =
      await checkUsernameAvailability(validUsername);
    if (uniqueError) {
      return { error: uniqueError };
    }
    if (!available) {
      return { error: "Username is already taken" };
    }

    // Build updateFields object
    const updateFields: {
      username?: string;
      phone?: string | null;
      updated_at: string;
    } = {
      updated_at: new Date().toISOString(),
    };

    if (validUsername !== undefined) updateFields.username = validUsername;
    // The optional phone field leaves a previously supplied number intact.
    if (validPhoneNumber !== undefined) updateFields.phone = validPhoneNumber;

    // Perform the update
    const { data: changed, error: updateError } = await supabase
      .from("profiles")
      .update(updateFields)
      .eq("id", user.id)
      .select("id")
      .maybeSingle();

    if (updateError) {
      safeConsole.log("Error updating profile:", updateError);
      if (
        "code" in updateError &&
        updateError.code === "23505" &&
        "message" in updateError &&
        typeof updateError.message === "string" &&
        updateError.message.includes("profiles_username_key")
      ) {
        return { error: "Username is already taken" };
      }
      return { error: "Failed to update profile" };
    }

    if (changed?.id !== user.id)
      return { error: "Your profile couldn’t be saved. Try again." };
    const metadataResult = await updateUserMetadataAndRefreshSession(
      supabase,
      user.user_metadata as Record<string, unknown> | null | undefined,
      {
        has_completed_onboarding: true,
        username: validUsername, // Also store in metadata for consistency
        phone: validPhoneNumber || null, // Store phone number in metadata
      },
      "initial onboarding",
    );

    if (metadataResult.error) {
      return metadataResult;
    }

    return { success: true };
  } catch (e) {
    safeConsole.error("Unexpected error in completeInitialOnboarding:", e);
    return { error: "An unexpected error occurred" };
  }
}

export async function markIntroTourAsComplete(): Promise<{
  success?: boolean;
  error?: string;
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "User not authenticated" };
  }

  try {
    const metadataResult = await updateUserMetadataAndRefreshSession(
      supabase,
      user.user_metadata as Record<string, unknown> | null | undefined,
      {
        has_completed_intro_tour: true,
      },
      "intro tour completion",
    );

    if (metadataResult.error) {
      return metadataResult;
    }

    return { success: true };
  } catch (e) {
    safeConsole.error("Unexpected error in markIntroTourAsComplete:", e);
    return { error: "An unexpected error occurred" };
  }
}
