import "server-only";

import {
  isAccountBlockedStatus,
  readAccountAccessFromMetadata,
} from "@/lib/auth/account-access";
import { getAuthUser } from "@/lib/supabase/auth-helpers";

/** Server Actions can run separately from the protected page. Check the
 * current account here, then check the role on the target resource. */
export async function verifiedActionIdentity() {
  const { user, error, requiresMfa, signedOut } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
    requireRegistered: true,
  });
  // Only the initial read can establish a guest. A failed factor or
  // deletion check must never turn a signed-in request into a guest write.
  if (error || requiresMfa) return { user: null, signedOut: false };
  if (!user) return { user: null, signedOut: signedOut === true };
  const access = readAccountAccessFromMetadata(user.app_metadata);
  return {
    user: isAccountBlockedStatus(access.status) ? null : user,
    signedOut: false,
  };
}

export async function verifiedActionUser() {
  return (await verifiedActionIdentity()).user;
}
