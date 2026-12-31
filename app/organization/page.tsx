import { publicMetadata } from "@/lib/i18n/public-metadata";
import { createClient } from "@/lib/supabase/server";
import { Metadata } from "next";
import OrganizationsDisplay from "./OrganizationsDisplay";
import type { Organization } from "@/types";
import {
  createRemoteReadonlyClient,
  getRemoteUserIdForLocalUser,
} from "@/lib/supabase/preview-source";
import { getServerPreviewSource } from "@/lib/supabase/preview-source.server";
import {
  chunkReportSourceIds,
  createReportSourceBudget,
  readReportSourcePages,
  type ReportSourcePage,
} from "@/lib/organization/report/source-pages";

type OrganizationRow = Organization & {
  description?: string | null;
  website?: string | null;
  logo_url?: string | null;
  created_at?: string | null;
  show_members_publicly?: boolean | null;
  public_member_count?: number | null;
};

const directoryFields =
  "id, name, username, description, logo_url, type, verified, created_at, show_members_publicly, public_member_count";

type UserMembership = {
  role: "admin" | "staff" | "member";
  organization_id: string;
};

// Discovery is searched and sorted locally, so silently discarding everything
// after the first API page also makes those schools impossible to find.
async function readDirectoryRows<Row extends { id: string }>(
  page: (
    after: string | null,
    limit: number,
  ) => PromiseLike<ReportSourcePage<Row>>,
) {
  try {
    return await readReportSourcePages(page, createReportSourceBudget(10_000));
  } catch {
    return null;
  }
}

export const metadata: Metadata = publicMetadata(
  "/organization",
  "Organizations",
  "Find schools, clubs and nonprofits that organize volunteer projects. Browse their profiles and learn how to join.",
);

function isLoopbackUrl(value: string | undefined) {
  if (!value) return false;
  try {
    return ["127.0.0.1", "localhost", "::1"].includes(new URL(value).hostname);
  } catch {
    return false;
  }
}

export default async function OrganizationsPage() {
  const supabase = await createClient();
  const previewSource = await getServerPreviewSource();
  const remoteReadonly =
    previewSource === "remote" ? createRemoteReadonlyClient() : null;
  const wantsRemotePreview = previewSource === "remote";
  const usingRemotePreview = wantsRemotePreview && Boolean(remoteReadonly);
  const readClient =
    usingRemotePreview && remoteReadonly ? remoteReadonly : supabase;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const previewWarning =
    wantsRemotePreview && !usingRemotePreview
      ? "Remote preview requested, but remote Supabase keys are missing or invalid. Falling back to local data."
      : null;
  const sourceBadge = usingRemotePreview ? "remote-preview" : "local-only";
  const isCsfFixturePresentation =
    !usingRemotePreview &&
    (process.env.CSF_LOCAL_FIXTURE_MODE === "1" ||
      Boolean(process.env.CSF_ISOLATED_WORK_DIR) ||
      isLoopbackUrl(process.env.NEXT_PUBLIC_SUPABASE_URL));
  const isLoggedIn = !!user;
  const effectiveUserId =
    user && usingRemotePreview
      ? getRemoteUserIdForLocalUser(user.email) || user.id
      : user?.id;

  // Share the public-safe rows between "Your organizations" and Discover.
  // Never fetch the base table or send its join and staff capabilities.
  const [directory, memberships, trust, application] = await Promise.all([
    readDirectoryRows<OrganizationRow>((after, limit) => {
      const query = readClient
        .from("organization_public_read_model")
        .select(directoryFields, after ? undefined : { count: "exact" })
        .order("id")
        .limit(limit);
      if (isCsfFixturePresentation) query.eq("username", "dvhs-csf");
      if (after) query.gt("id", after);
      return query;
    }),
    effectiveUserId
      ? readDirectoryRows<UserMembership & { id: string }>((after, limit) => {
          const query = readClient
            .from("organization_members")
            .select(
              "id, role, organization_id",
              after ? undefined : { count: "exact" },
            )
            .eq("user_id", effectiveUserId)
            .eq("status", "active")
            .order("id")
            .limit(limit);
          if (after) query.gt("id", after);
          return query;
        })
      : [],
    user ? supabase.rpc("is_trusted_member", { p_user: user.id }) : null,
    user
      ? supabase
          .from("trusted_member")
          .select("status")
          .eq("id", user.id)
          .maybeSingle()
      : null,
  ]);
  const applicationStatus = application?.data?.status ?? null;
  const isTrusted = trust?.data === true || applicationStatus === true;
  const organizations = directory ?? [];
  const active = memberships ?? [];
  const byId = new Map(organizations.map((org) => [org.id, org]));
  // Keep a student's schools accessible during a discovery outage and when
  // only a subset of fictional schools are listed in the local directory.
  const missing = active
    .map((row) => row.organization_id)
    .filter((id) => !byId.has(id));
  let membershipReadFailed = !memberships;
  for (const ids of chunkReportSourceIds(missing)) {
    const extra = await readClient
      .from("organization_public_read_model")
      .select(directoryFields)
      .in("id", ids);
    if (extra.error || extra.data?.length !== ids.length)
      membershipReadFailed = true;
    for (const org of (extra.data ?? []) as OrganizationRow[])
      byId.set(org.id, org);
  }
  const userMemberships = active.map((row) => ({
    role: row.role,
    organizations: byId.get(row.organization_id) ?? null,
  }));
  const orgMemberCounts = Object.fromEntries(
    [...byId.values()].map((org) => [
      org.id,
      org.show_members_publicly === false
        ? null
        : (org.public_member_count ?? null),
    ]),
  );

  return (
    <OrganizationsDisplay
      organizations={organizations}
      memberCounts={orgMemberCounts}
      isLoggedIn={isLoggedIn}
      userMemberships={userMemberships}
      isTrusted={isTrusted}
      applicationStatus={applicationStatus}
      sourceBadge={sourceBadge}
      previewWarning={previewWarning}
      directoryReadFailed={!directory}
      membershipReadFailed={membershipReadFailed}
    />
  );
}
