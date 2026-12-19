"use server";
import { safeConsole } from "@/lib/safe-console";

import { isTurnstileTokenRequired } from "@/lib/turnstile";
import { normalizeRedirectPath } from "@/app/signup/redirect-utils";
import { passwordRecoveryPath } from "./continuation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { runOnCanonicalAuthOrigin } from "@/app/signup/canonical-auth-request";

const resetPasswordSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address"),
  turnstileToken: z.string().trim().max(2048).nullish(),
});

type ErrorResponse = {
  server?: string[];
  email?: string[];
};

type ResetPasswordResult =
  { success: true; error?: never } | { success?: never; error: ErrorResponse };

export async function requestPasswordReset(
  formData: FormData,
): Promise<ResetPasswordResult> {
  const validatedFields = resetPasswordSchema.safeParse({
    email: formData.get("email"),
    turnstileToken: formData.get("turnstileToken"),
  });

  if (!validatedFields.success) {
    const fields = validatedFields.error.flatten().fieldErrors;
    return {
      error: fields.email
        ? { email: fields.email }
        : { server: ["Complete the security check, then try again."] },
    };
  }

  const requestedRedirect = formData.get("redirect");
  const continuation = normalizeRedirectPath(
    typeof requestedRedirect === "string" ? requestedRedirect : null,
  );
  return runOnCanonicalAuthOrigin(
    passwordRecoveryPath("/reset-password", continuation),
    async (origin) => {
      const token = validatedFields.data.turnstileToken;
      const captchaToken = token === "turnstile-bypass" ? null : token;
      if (!captchaToken && isTurnstileTokenRequired()) {
        return {
          error: { server: ["Complete the security check, then try again."] },
        };
      }
      try {
        const supabase = await createClient();
        const callback = new URL("/auth/callback", origin);
        callback.searchParams.set("type", "recovery");
        if (continuation)
          callback.searchParams.set("redirectAfterAuth", continuation);
        const resetOptions: { redirectTo: string; captchaToken?: string } = {
          redirectTo: callback.toString(),
        };

        if (captchaToken) {
          resetOptions.captchaToken = captchaToken;
        }

        // Send password reset email. Provider and user-existence errors are
        // intentionally swallowed here to prevent email enumeration.
        const { error } = await supabase.auth.resetPasswordForEmail(
          validatedFields.data.email,
          resetOptions,
        );

        if (error) {
          safeConsole.error("Password reset error:", error);
        }

        return { success: true };
      } catch (error) {
        // Network or unexpected runtime errors: still return success to avoid
        // leaking whether the email address exists, but log the real cause.
        safeConsole.error("Password reset error:", error);
        return { success: true };
      }
    },
  );
}
