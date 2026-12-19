"use server";

import { z } from "zod";
import { passwordSchema } from "@/lib/auth/password-policy";
import { createRecoveryClient } from "@/lib/supabase/recovery-client";

const resetPasswordSchema = z.object({
  password: passwordSchema,
  token: z.string().trim().min(1).max(2048),
});
type ResetResult =
  | { success: true; signOutWarning?: boolean; error?: never }
  | {
      success?: never;
      error: { server?: string[]; password?: string[] };
      restart?: boolean;
    };

const expired =
  "This link is invalid or has expired. Request a new link and open it in the same browser.";
const unknown =
  "We couldn’t confirm the password change. Try signing in with your new password before requesting another link.";
function restart(message: string): ResetResult {
  return { error: { server: [message] }, restart: true };
}
async function closeRecovery(
  auth: Awaited<ReturnType<typeof createRecoveryClient>>,
  scope: "local" | "global",
) {
  try {
    const { error } = await auth.signOut({ scope });
    return !error;
  } catch {
    return false;
  }
}

export async function updatePassword(formData: FormData): Promise<ResetResult> {
  const result = resetPasswordSchema.safeParse({
    password: formData.get("password"),
    token: formData.get("token"),
  });
  if (!result.success) {
    const errors = result.error.flatten().fieldErrors;
    if (errors.token) return restart(expired);
    return { error: { password: errors.password } };
  }

  // Only an exchange tied to the recovery request can change a password.
  // Never fall back to a previously signed-in user or retry a consumed code.
  let auth;
  let exchange;
  try {
    auth = await createRecoveryClient();
    exchange = await auth.exchangeCodeForSession(result.data.token);
  } catch {
    return restart(
      "We couldn’t open this reset link. Request a new link in this browser.",
    );
  }
  if (exchange.error || !exchange.data.session) return restart(expired);
  if (
    // The pinned SDK includes its PKCE flow marker at runtime while the
    // public response type lists only user and session. Fail closed if absent.
    !("redirectType" in exchange.data) ||
    exchange.data.redirectType !== "recovery" ||
    !exchange.data.user?.id ||
    exchange.data.session.user.id !== exchange.data.user.id
  ) {
    await closeRecovery(auth, "local");
    return restart(expired);
  }

  let changed = false;
  let signedOut = false;
  try {
    const updated = await auth.updateUser({ password: result.data.password });
    if (updated.error) {
      const code = updated.error.code;
      if (code === "weak_password" || code === "same_password") {
        return restart(
          "Choose a different, stronger password. Request a new link to try again.",
        );
      }
      if (code === "insufficient_aal" || code === "reauthentication_needed") {
        return restart(
          "This account needs an additional security check. Sign in to update your password under Account security or contact support.",
        );
      }
      return restart(unknown);
    }
    if (updated.data.user?.id !== exchange.data.user.id)
      return restart(unknown);
    changed = true;
  } catch {
    return restart(unknown);
  } finally {
    signedOut = await closeRecovery(auth, changed ? "global" : "local");
  }

  return signedOut
    ? { success: true }
    : { success: true, signOutWarning: true };
}
