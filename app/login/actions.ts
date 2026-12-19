"use server";
import { safeConsole } from "@/lib/safe-console";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { AuthUser } from "@/lib/supabase/types";
import {
  buildMfaRedirectPath,
  resolvePostAuthRedirectPath,
} from "@/lib/auth/mfa";
import {
  buildStaffInviteRedirectPath,
  savedStaffInviteOrganization,
} from "@/lib/organization/staff-invite-outcome";
import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { applyStaffInviteForUser } from "@/lib/organization/staff-invite";
import { getAdminClient } from "@/lib/supabase/admin";
import { applyVerifiedDomainAffiliation } from "@/lib/organization/verified-domain-affiliation";
import { runOnCanonicalAuthOrigin } from "@/app/signup/canonical-auth-request";

const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
  turnstileToken: z.string().nullish(),
});

export async function signInWithGoogle(
  redirectAfterAuth?: string | null,
  inviteContext?: { staffToken?: string; orgUsername?: string } | null,
) {
  const loginParams = new URLSearchParams();
  if (redirectAfterAuth)
    loginParams.set("redirectAfterAuth", redirectAfterAuth);
  if (inviteContext?.staffToken) {
    loginParams.set("staffToken", inviteContext.staffToken);
  }
  if (inviteContext?.orgUsername) {
    loginParams.set("orgUsername", inviteContext.orgUsername);
  }
  const canonicalLoginPath = loginParams.size
    ? `/login?${loginParams.toString()}`
    : "/login";

  return runOnCanonicalAuthOrigin(canonicalLoginPath, async (origin) => {
    const supabase = await createClient();

    let redirectTo = `${origin}/auth/callback`;
    const params = new URLSearchParams();

    if (redirectAfterAuth) {
      params.set("redirectAfterAuth", redirectAfterAuth);
    }

    if (inviteContext?.staffToken) {
      params.set("staffToken", inviteContext.staffToken);
    }

    if (inviteContext?.orgUsername) {
      params.set("orgUsername", inviteContext.orgUsername);
    }

    const queryString = params.toString();
    if (queryString) {
      redirectTo += `?${queryString}`;
    }

    const {
      data: { url },
      error,
    } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        queryParams: {
          access_type: "offline",
          scope: "openid email profile",
        },
        redirectTo,
      },
    });

    if (error) {
      safeConsole.error("Google OAuth error:", error);
      return {
        error: {
          server: ["Unable to start Google sign-in. Please try again."],
        },
      };
    }

    return { url };
  });
}

export async function applyPostLoginAffiliations(
  staffToken?: string | null,
  orgUsername?: string | null,
  reviewExplicitInvitation = false,
) {
  const { user, error } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
  });
  if (error || !user) {
    return {
      inviteOutcome: null,
      error: error?.message ?? "Not authenticated",
    };
  }

  // Opening a new invitation should never consume an older saved staff link.
  if (reviewExplicitInvitation) {
    return {
      inviteOutcome: null,
      domainOutcome: await applyVerifiedDomainAffiliation(user.id),
    };
  }
  return finishAffiliations(user, staffToken, orgUsername);
}

// An existing session can resume its own saved invitation from the login
// continuation. Re-read the current actor and saved organization on POST.
export async function continueSavedStaffInvitation(
  expectedUserId: string,
  expectedOrg: string,
  returnPath: string,
) {
  const fallbackPath = resolvePostAuthRedirectPath(returnPath);
  const loginPath = `/login?redirect=${encodeURIComponent(fallbackPath)}`;
  const { user, error, requiresMfa } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
  });
  if (requiresMfa) redirect(buildMfaRedirectPath(loginPath));
  if (error || !user) redirect(loginPath);
  if (
    user.id !== expectedUserId ||
    !expectedOrg ||
    savedStaffInviteOrganization(user.user_metadata) !== expectedOrg
  )
    redirect(fallbackPath);

  const { inviteOutcome } = await finishAffiliations(user);
  redirect(
    inviteOutcome
      ? buildStaffInviteRedirectPath(inviteOutcome, { fallbackPath })
      : fallbackPath,
  );
}

async function finishAffiliations(
  user: AuthUser,
  staffToken?: string | null,
  orgUsername?: string | null,
) {
  const domainOutcome = await applyVerifiedDomainAffiliation(user.id);
  const metadata = user.user_metadata ?? {};
  const pendingStaffToken =
    typeof metadata.pending_staff_token === "string"
      ? metadata.pending_staff_token
      : null;
  const pendingOrgUsername =
    typeof metadata.pending_staff_org_username === "string"
      ? metadata.pending_staff_org_username
      : null;
  const hasExplicitInvite = Boolean(staffToken && orgUsername);
  const resolvedStaffToken = hasExplicitInvite ? staffToken : pendingStaffToken;
  const resolvedOrgUsername = hasExplicitInvite
    ? orgUsername
    : pendingOrgUsername;

  const inviteOutcome =
    resolvedStaffToken && resolvedOrgUsername
      ? await applyStaffInviteForUser({
          userId: user.id,
          staffToken: resolvedStaffToken,
          orgUsername: resolvedOrgUsername,
        })
      : null;

  if (
    inviteOutcome &&
    inviteOutcome.status !== "paused" &&
    !inviteOutcome.retryable &&
    resolvedStaffToken === pendingStaffToken &&
    resolvedOrgUsername === pendingOrgUsername
  ) {
    const admin = getAdminClient();
    await admin.auth.admin.updateUserById(user.id, {
      user_metadata: {
        pending_staff_token: null,
        pending_staff_org_username: null,
      },
    });
  }

  return { inviteOutcome, domainOutcome };
}

export async function login(formData: FormData) {
  const supabase = await createClient();
  const turnstileToken = formData.get("turnstileToken") as string;

  const validatedFields = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    turnstileToken,
  });

  if (!validatedFields.success) {
    return { error: validatedFields.error.flatten().fieldErrors };
  }

  // Pass the CAPTCHA token to Supabase - it will handle verification
  const signInOptions: {
    email: string;
    password: string;
    options?: { captchaToken: string };
  } = {
    email: validatedFields.data.email,
    password: validatedFields.data.password,
  };

  if (turnstileToken) {
    signInOptions.options = { captchaToken: turnstileToken };
  }

  const { data, error } = await supabase.auth.signInWithPassword(signInOptions);

  if (error) {
    return { error: { server: [error.message] } };
  }

  // Revalidate all routes to clear cached auth state
  revalidatePath("/", "layout");

  // Return the session so LoginClient can immediately use it
  // This is the critical fix - the server action returns the authenticated user
  return {
    success: true,
    session: data.session,
  };
}
