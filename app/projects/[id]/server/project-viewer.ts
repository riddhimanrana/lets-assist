import "server-only";
import { cache } from "react";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { createClient } from "@/lib/supabase/server";
import { ACTIVE_ORGANIZATION_MEMBER_STATUS } from "@/lib/projects/management-access";

// Metadata, visibility and the page use one request-scoped identity. These
// helpers are private to server reads. Mutations revalidate independently.
export const readProjectViewer = cache(() => getAuthUser());

export const readProjectMembership = cache(
  async (userId: string, organizationId: string) => {
    const db = await createClient();
    return db
      .from("organization_members")
      .select("organization_id,role,status")
      .eq("user_id", userId)
      .eq("organization_id", organizationId)
      .eq("status", ACTIVE_ORGANIZATION_MEMBER_STATUS)
      .maybeSingle();
  },
);
