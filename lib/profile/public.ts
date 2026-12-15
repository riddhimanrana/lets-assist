import "server-only";
import { getAdminClient } from "@/lib/supabase/admin";

export type PublicProfileRecord = {
  id: string;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
  created_at: string | null;
  profile_visibility: string | null;
  trusted_member: boolean | null;
};

export type ProjectCreatorProfileRecord = PublicProfileRecord & {
  email: string | null;
};

const PUBLIC_PROFILE_SELECT =
  "id, username, full_name, avatar_url, created_at, profile_visibility, trusted_member";

export async function getPublicProfileById(id: string) {
  const admin = getAdminClient();
  return admin
    .from("public_profile_read_model")
    .select(PUBLIC_PROFILE_SELECT)
    .eq("id", id)
    .maybeSingle<PublicProfileRecord>();
}

export async function getProjectCreatorProfileById(id: string) {
  const admin = getAdminClient();
  return admin
    .from("profiles")
    .select(
      "id, username, full_name, avatar_url, created_at, profile_visibility, trusted_member, email",
    )
    .eq("id", id)
    .maybeSingle<ProjectCreatorProfileRecord>();
}

export async function getPublicProfileByUsername(username: string) {
  const admin = getAdminClient();
  return admin
    .from("public_profile_read_model")
    .select(PUBLIC_PROFILE_SELECT)
    .eq("username", username)
    .maybeSingle<PublicProfileRecord>();
}

export async function getPublicProfilesByIds(ids: string[]) {
  if (ids.length === 0) {
    return { data: [] as PublicProfileRecord[], error: null };
  }

  const admin = getAdminClient();
  const { data, error } = await admin
    .from("public_profile_read_model")
    .select(PUBLIC_PROFILE_SELECT)
    .in("id", ids);

  return {
    data: (data as PublicProfileRecord[] | null) ?? [],
    error,
  };
}

// Call only after checking project visibility. A viewable project does not
// make a private profile public. Contact details require an actual role on
// this project. A rejected volunteer may still contact the coordinator.
export function projectCoordinatorForViewer(
  profile: ProjectCreatorProfileRecord,
  viewer: { isCreator: boolean; canManageProject: boolean; hasSignup: boolean },
): ProjectCreatorProfileRecord | null {
  if (!viewer.isCreator && profile.profile_visibility !== "public") return null;
  const contact =
    viewer.isCreator || viewer.canManageProject || viewer.hasSignup;
  return { ...profile, email: contact ? profile.email : null };
}
