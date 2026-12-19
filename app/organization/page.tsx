import type { Metadata } from "next";
import { readTrustedAccess } from "@/lib/organization/trusted-access";
import { createClient } from "@/lib/supabase/server";
import {
  createRemoteReadonlyClient,
  getRemoteUserIdForLocalUser,
} from "@/lib/supabase/preview-source";
import { getServerPreviewSource } from "@/lib/supabase/preview-source.server";
import {
  readDirectoryMemberships,
  readOrganizationDirectory,
} from "./directory-read";
import OrganizationsDisplay from "./OrganizationsDisplay";

export const metadata: Metadata = {
  title: "Organizations",
  description: "Explore volunteer groups, find your team, or join with a code.",
};

export default async function OrganizationsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const [supabase, previewSource, query] = await Promise.all([
    createClient(),
    getServerPreviewSource(),
    searchParams,
  ]);
  const remote =
    previewSource === "remote" ? createRemoteReadonlyClient() : null;
  const readClient = remote ?? supabase;
  // Shared local is a normal platform directory. Only the dedicated chapter
  // environment requests a single-organization presentation.
  const fixtureOnly =
    !remote &&
    (process.env.CSF_LOCAL_FIXTURE_MODE === "1" ||
      Boolean(process.env.CSF_ISOLATED_WORK_DIR));
  const directory = readOrganizationDirectory(readClient, fixtureOnly).catch(
    () => null,
  );
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const viewer =
    user && remote
      ? getRemoteUserIdForLocalUser(user.email) || user.id
      : user?.id;
  const [organizations, memberships, access] = await Promise.all([
    directory,
    viewer
      ? readDirectoryMemberships(readClient, viewer).catch(() => null)
      : [],
    user ? readTrustedAccess(supabase, user.id) : null,
  ]);
  const visibleIds = new Set(organizations?.map((org) => org.id));
  return (
    <OrganizationsDisplay
      organizations={organizations ?? []}
      invalidJoinLink={query.error === "invalid-code"}
      directoryUnavailable={organizations === null}
      membershipUnavailable={memberships === null}
      isLoggedIn={Boolean(user)}
      userMemberships={
        memberships?.filter((membership) =>
          visibleIds.has(membership.organization_id),
        ) ?? []
      }
      access={access?.state}
      previewWarning={
        previewSource === "remote"
          ? remote
            ? "Remote preview is read-only. Changes apply only to the local environment."
            : "Remote preview is unavailable. Showing local organizations."
          : null
      }
    />
  );
}
