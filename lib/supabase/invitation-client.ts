import "server-only";
import { createClient } from "@supabase/supabase-js";
import { isInvitationToken } from "@/lib/organization/invitation-utils";
import { SUPABASE_DB_OPTIONS } from "./retry-policy";

// Preview uses the pending-link policy even when another account is signed in.
// Acceptance must use the authenticated request client and verify the recipient.
export function createInvitationPreviewClient(token: string) {
  if (!isInvitationToken(token)) throw new Error("Invalid invitation token");

  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      db: SUPABASE_DB_OPTIONS,
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { headers: { "x-invitation-token": token } },
    },
  );
}
