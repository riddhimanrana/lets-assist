import { safeConsole } from "@/lib/safe-console";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { staffInvitationPath } from "@/lib/auth/account-entry";
import {
  isRetryableAuthError,
  withRetryableAuthOperation,
} from "@/lib/supabase/retry-auth";
import {
  isCsfConnectRedirect,
  normalizeRedirectPath,
} from "@/app/signup/redirect-utils";
import { resolveAuthRedirectOrigin } from "@/app/signup/request-origin";
import {
  getAccountAccessErrorCode,
  isAccountBlockedStatus,
  readAccountAccessFromMetadata,
} from "@/lib/auth/account-access";
import {
  resolvePostAuthRedirectPath,
  buildMfaRedirectPath,
  shouldPromptForMfaChallenge,
  deriveAuthenticatorAssurance,
  type MfaListFactorsLike,
} from "@/lib/auth/mfa";
import { getGoogleSigninCapRestriction } from "@/lib/security/google-cap";
import { applyVerifiedDomainAffiliation } from "@/lib/organization/verified-domain-affiliation";
import { isRestartableAuthFlowError } from "@/lib/auth/auth-flow-recovery";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const authOrigin = resolveAuthRedirectOrigin(request.headers.get("host"));
  const code = searchParams.get("code");
  const type = searchParams.get("type");
  const from = searchParams.get("from");
  const redirectAfterAuth = searchParams.get("redirectAfterAuth");
  const error = searchParams.get("error");
  const errorCode = searchParams.get("error_code");
  const error_description = searchParams.get("error_description");
  const staffToken = searchParams.get("staffToken");
  const orgUsername = searchParams.get("orgUsername");

  const continuation = staffToken
    ? staffInvitationPath(staffToken, orgUsername)
    : normalizeRedirectPath(redirectAfterAuth);
  // Keep the intended local destination across every retry. Provider
  // messages and private account restrictions do not belong in a URL.
  function retrySignIn(
    reason:
      | "network-timeout"
      | "auth-flow-expired"
      | "email-password-exists"
      | "google-signin-disabled",
  ) {
    const url = new URL("/login", authOrigin);
    url.searchParams.set("error", reason);
    if (continuation) url.searchParams.set("redirect", continuation);
    url.hash = "#";
    return NextResponse.redirect(url.toString());
  }
  function signInError() {
    if (from === "authentication")
      return NextResponse.redirect(
        `${authOrigin}/account/authentication?error=linking_failed`,
      );
    const url = new URL("/error", authOrigin);
    if (errorCode === "otp_expired" || error === "access_denied")
      url.searchParams.set(
        "code",
        errorCode === "otp_expired" ? errorCode : "access_denied",
      );
    if (continuation) url.searchParams.set("redirect", continuation);
    url.hash = "#";
    return NextResponse.redirect(url.toString());
  }

  // For password reset flow
  if (type === "recovery") {
    const resetUrl = new URL("/reset-password", authOrigin);
    if (
      code &&
      !error &&
      !errorCode &&
      !error_description &&
      searchParams.getAll("code").length === 1 &&
      code !== "." &&
      code !== ".." &&
      code.length <= 2048
    ) {
      resetUrl.pathname += "/" + encodeURIComponent(code);
    } else {
      resetUrl.searchParams.set("error", "recovery-expired");
    }
    if (continuation) resetUrl.searchParams.set("redirect", continuation);
    return NextResponse.redirect(resetUrl.toString());
  }

  // Handle errors for all flows
  if (error) {
    if (
      isRestartableAuthFlowError({
        code: errorCode ?? error,
        message: error_description,
      })
    ) {
      safeConsole.info("OAuth callback requires a new auth flow");
      if (from === "authentication") {
        return NextResponse.redirect(
          `${authOrigin}/account/authentication?error=linking_failed`,
        );
      }
      return retrySignIn("auth-flow-expired");
    }

    if (
      from !== "authentication" &&
      error_description?.includes("email already exists")
    )
      return retrySignIn("email-password-exists");
    return signInError();
  }

  // Normal OAuth flow or email verification
  if (!error && code) {
    const supabase = await createClient();

    // First, check if this is an email verification (signup) or OAuth by checking the code without creating a session
    // For email verification, we want to show success page without logging in
    // For OAuth, we want to create a session and profile

    // Try to exchange the code for session info (without storing session)
    let exchangeResult: Awaited<
      ReturnType<typeof supabase.auth.exchangeCodeForSession>
    >;

    try {
      exchangeResult = await withRetryableAuthOperation(async () => {
        const result = await supabase.auth.exchangeCodeForSession(code || "");

        // Retry only transient network/auth fetch failures.
        if (result.error && isRetryableAuthError(result.error)) {
          throw result.error;
        }

        return result;
      });
    } catch (retryError) {
      safeConsole.error("Session exchange retry exhausted:", retryError);

      if (!isRetryableAuthError(retryError)) {
        return signInError();
      }

      if (from === "authentication") {
        return NextResponse.redirect(
          `${authOrigin}/account/authentication?error=linking_failed`,
        );
      }

      return retrySignIn("network-timeout");
    }

    const { error: exchangeError } = exchangeResult;

    if (!exchangeError) {
      try {
        const {
          data: { user },
          error: userError,
        } = await supabase.auth.getUser();

        if (userError || !user) {
          safeConsole.error(
            "Authenticated user lookup failed after code exchange:",
            userError,
          );

          if (from === "authentication") {
            return NextResponse.redirect(
              `${authOrigin}/account/authentication?error=linking_failed`,
            );
          }

          return signInError();
        }

        const accountAccess = readAccountAccessFromMetadata(
          user.app_metadata ?? null,
        );

        if (isAccountBlockedStatus(accountAccess.status)) {
          await supabase.auth.signOut();

          const loginUrl = new URL(`${authOrigin}/login`);
          const errorCode = getAccountAccessErrorCode(accountAccess.status);

          if (errorCode) {
            loginUrl.searchParams.set("error", errorCode);
          }

          return NextResponse.redirect(loginUrl.toString());
        }

        const adminClient = getAdminClient();

        // Check if this email is blacklisted (catches OAuth signups with a banned email)
        if (user.email) {
          const { data: blacklisted } = await adminClient
            .from("banned_emails")
            .select("email")
            .eq("email", user.email.trim().toLowerCase())
            .maybeSingle();

          if (blacklisted) {
            await supabase.auth.signOut();
            return NextResponse.redirect(
              `${authOrigin}/login?error=account-banned`,
            );
          }
        }

        // Handle account linking redirection for authentication page
        if (from === "authentication") {
          return NextResponse.redirect(
            `${authOrigin}/account/authentication?success=linked`,
          );
        }

        // Check if this is an email verification (signup confirmation)
        // Detect by checking if the user was just created (within last 5 minutes)
        const userCreatedAt = new Date(user.created_at);
        const now = new Date();
        const timeSinceCreation = now.getTime() - userCreatedAt.getTime();
        const isRecentSignup = timeSinceCreation < 5 * 60 * 1000; // 5 minutes

        // Check if user has completed onboarding
        const userMetadata = user.user_metadata as {
          has_completed_onboarding?: boolean;
        } | null;
        const hasCompletedOnboarding =
          userMetadata?.has_completed_onboarding === true;

        // Check if this is an OAuth login (Google, etc.) by checking identities
        const identities = (
          user as { identities?: Array<{ provider?: string | null }> }
        ).identities;
        const isOAuthLogin =
          !!identities &&
          identities.length > 0 &&
          identities.some((identity) => identity.provider !== "email");
        const isGoogleOAuthLogin =
          !!identities &&
          identities.length > 0 &&
          identities.some((identity) => identity.provider === "google");

        const googleCapRestriction = getGoogleSigninCapRestriction(
          user.app_metadata ?? null,
        );

        if (isGoogleOAuthLogin && googleCapRestriction.disabled) {
          await supabase.auth.signOut();

          return retrySignIn("google-signin-disabled");
        }

        // ONLY show verification success page for email/password signups (not OAuth)
        // If this is a recent email/password signup verification, DON'T sign in the user
        // Just show the success page
        if (
          isRecentSignup &&
          !hasCompletedOnboarding &&
          !redirectAfterAuth &&
          !isOAuthLogin
        ) {
          const userEmail = user.email;
          // Sign out to clear the session that was just created
          await supabase.auth.signOut();

          const redirectUrl = new URL(
            `${authOrigin}/auth/verification-success`,
          );
          redirectUrl.searchParams.set("type", "signup");
          if (userEmail) {
            redirectUrl.searchParams.set("email", userEmail);
          }
          return NextResponse.redirect(redirectUrl.toString());
        }

        // This is an OAuth flow or existing user - create/update profile
        const { data: existingProfile } = (await supabase
          .from("profiles")
          .select("*")
          .eq("id", user.id)
          .single()) as { data: Record<string, unknown> | null };

        if (!existingProfile) {
          // Get user's full name and avatar from identity data, then fallback to metadata
          const identities = (
            user as {
              identities?: Array<{ identity_data?: Record<string, unknown> }>;
            }
          ).identities;
          const identityData = identities?.[0]?.identity_data as
            | {
                full_name?: string;
                name?: string;
                avatar_url?: string;
                picture?: string;
              }
            | undefined;
          const userMetadata = user.user_metadata as {
            full_name?: string;
            name?: string;
            avatar_url?: string;
            picture?: string;
          } | null;
          const fullName =
            identityData?.full_name ||
            identityData?.name ||
            userMetadata?.full_name ||
            userMetadata?.name ||
            "Unknown User";

          // Try to get the highest quality avatar URL available
          const avatarUrl =
            identityData?.avatar_url ||
            identityData?.picture ||
            userMetadata?.avatar_url ||
            userMetadata?.picture;

          // Create profile with email
          const { error: profileError } = (await supabase
            .from("profiles")
            .insert({
              id: user.id,
              full_name: fullName,
              username: `user_${user.id?.slice(0, 8)}`,
              avatar_url: avatarUrl,
              email: user.email,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })) as { error: { message?: string } | null };

          if (profileError) {
            safeConsole.error("Profile creation error:", profileError);
            throw profileError;
          }

          // Handle auto-join by email domain for new OAuth users
          if (user.email) {
            try {
              await applyVerifiedDomainAffiliation(user.id);
            } catch (affiliationError) {
              safeConsole.error(
                "Error processing email affiliation:",
                affiliationError,
              );
              // Don't fail signup if affiliation processing fails
            }
          }

          // OAuth signups cannot carry signup metadata the way auth.signUp
          // does, so mark CSF cohort-link signups here instead: skip the
          // generic platform tour and tag the flow for the CSF onboarding UI.
          if (
            isCsfConnectRedirect(redirectAfterAuth) &&
            (user.user_metadata as { signup_flow?: string } | null)
              ?.signup_flow !== "csf_connect"
          ) {
            const { error: csfMetadataError } = await supabase.auth.updateUser({
              data: {
                signup_flow: "csf_connect",
                has_completed_intro_tour: true,
              },
            });

            if (csfMetadataError) {
              // Metadata tagging is best-effort; the connect flow still works
              // without it, the user just sees the generic onboarding instead.
              safeConsole.error(
                "Failed to tag CSF connect signup metadata:",
                csfMetadataError,
              );
            }
          }
        } else {
          // Update email in case it changed
          const { error: updateError } = (await supabase
            .from("profiles")
            .update({
              email: user.email,
              updated_at: new Date().toISOString(),
            })
            .eq("id", user.id)) as { error: { message?: string } | null };

          if (updateError) {
            safeConsole.error("Profile update error:", updateError);
            throw updateError;
          }
        }

        // Check if user needs MFA challenge before redirecting
        const { data: claimsData, error: claimsError } =
          await supabase.auth.getClaims();

        if (claimsError && process.env.NODE_ENV === "development") {
          safeConsole.debug(
            "Could not fetch auth claims during callback:",
            claimsError,
          );
        }

        const currentAal =
          typeof claimsData?.claims?.aal === "string"
            ? claimsData.claims.aal
            : null;
        let mfaFactors: MfaListFactorsLike = { totp: [], phone: [] };

        try {
          const { data: factors } = await supabase.auth.mfa.listFactors();
          if (factors) {
            mfaFactors = factors as MfaListFactorsLike;
          }
        } catch (mfaError) {
          safeConsole.debug(
            "Could not fetch MFA factors during callback:",
            mfaError,
          );
        }

        const userNeedsMfa = shouldPromptForMfaChallenge(
          deriveAuthenticatorAssurance(currentAal, mfaFactors),
          mfaFactors,
        );

        // OAuth proves identity. Even an older callback carrying a staff
        // credential must lead to a review before membership changes.
        const destinationPath =
          staffToken && orgUsername
            ? staffInvitationPath(staffToken, orgUsername)
            : resolvePostAuthRedirectPath(redirectAfterAuth);
        if (userNeedsMfa) {
          return NextResponse.redirect(
            `${authOrigin}${buildMfaRedirectPath(destinationPath)}`,
          );
        }

        return NextResponse.redirect(`${authOrigin}${destinationPath}`);
      } catch (error) {
        safeConsole.error("Error in callback:", error);
        return signInError();
      }
    } else {
      if (isRestartableAuthFlowError(exchangeError)) {
        safeConsole.info("OAuth session exchange requires a new auth flow", {
          code: exchangeError?.code ?? "unclassified",
        });
        if (from === "authentication") {
          return NextResponse.redirect(
            `${authOrigin}/account/authentication?error=linking_failed`,
          );
        }
        return retrySignIn("auth-flow-expired");
      }

      safeConsole.error("Session error:", exchangeError);
      if (from === "authentication") {
        return NextResponse.redirect(
          `${authOrigin}/account/authentication?error=linking_failed`,
        );
      }
      if (exchangeError?.message?.includes("email already exists")) {
        return retrySignIn("email-password-exists");
      }
      return signInError();
    }
  }

  return signInError();
}
