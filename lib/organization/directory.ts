import type { Organization } from "@/types";
import { formatOrganizationTypeLabel } from "@/components/organization/organization-type-label";

export type DirectoryOrganization = Pick<
  Organization,
  "id" | "name" | "username" | "type" | "verified" | "description" | "logo_url"
> & {
  created_at: string | null;
  memberCount: number | null;
};
export type DirectoryMembership = {
  organization_id: string;
  role: "admin" | "staff" | "member";
};

export const directorySortOptions = [
  { label: "Verified first", value: "verified-first" },
  { label: "Newest first", value: "newest" },
  { label: "Oldest first", value: "oldest" },
  { label: "Alphabetical", value: "alphabetical" },
] as const;

export type DirectoryFilters = {
  search: string;
  type: string;
  verified: boolean;
  managing: boolean;
  sort: (typeof directorySortOptions)[number]["value"];
};
export const initialDirectoryFilters: DirectoryFilters = {
  search: "",
  type: "",
  verified: false,
  managing: false,
  sort: "verified-first",
};

function normalize(value: string) {
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .trim();
}

export function indexOrganizations(
  organizations: DirectoryOrganization[],
  memberships: DirectoryMembership[],
) {
  const roles = new Map(
    memberships.map((membership) => [
      membership.organization_id,
      membership.role,
    ]),
  );
  return organizations.map((org) => {
    const role = roles.get(org.id);
    return {
      org,
      role,
      managing: role === "admin" || role === "staff",
      searchable: normalize(
        [
          org.name,
          org.username,
          org.description,
          org.type,
          formatOrganizationTypeLabel(org.type),
        ].join(" "),
      ),
      created: Date.parse(org.created_at || "") || 0,
    };
  });
}

type DirectoryEntry = ReturnType<typeof indexOrganizations>[number];

export function filterOrganizations(
  index: DirectoryEntry[],
  filters: DirectoryFilters,
) {
  const query = normalize(filters.search);
  const handleOnly = query.startsWith("@");
  const needle = handleOnly ? query.slice(1) : query;
  const matches = index.filter(
    ({ org, managing, searchable }) =>
      (!filters.type || filters.type === org.type) &&
      (!filters.verified || org.verified) &&
      (!filters.managing || managing) &&
      (!needle ||
        (handleOnly ? normalize(org.username) : searchable).includes(needle)),
  );
  matches.sort((a, b) => {
    const byName = () =>
      a.org.name.localeCompare(b.org.name, "en") ||
      a.org.id.localeCompare(b.org.id);
    if (filters.sort === "alphabetical") return byName();
    if (filters.sort === "verified-first" && a.org.verified !== b.org.verified)
      return a.org.verified ? -1 : 1;
    return (
      (filters.sort === "oldest"
        ? a.created - b.created
        : b.created - a.created) || byName()
    );
  });
  return {
    userOrgs: matches.filter((entry) => entry.role),
    otherOrgs: matches.filter((entry) => !entry.role),
  };
}
