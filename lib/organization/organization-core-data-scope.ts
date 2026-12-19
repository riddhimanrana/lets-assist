import type { OrganizationNavigationBehavior } from "@/types";

/** Select data after resolving aliases, permissions and plugin replacements. */
export function getOrganizationCoreDataScope({
  activeTab,
  canViewMembers,
  navigation,
  projectsHidden = false,
}: {
  activeTab: string;
  canViewMembers: boolean;
  navigation: OrganizationNavigationBehavior;
  projectsHidden?: boolean;
}) {
  const replaced = navigation.coreTabReplacements;
  const overview =
    activeTab === "overview" &&
    !navigation.hideOverviewTab &&
    !replaced?.overview;
  return {
    overview,
    memberCount: canViewMembers && !navigation.hideMemberCount,
    memberRows:
      activeTab === "members" &&
      canViewMembers &&
      !navigation.hideMembersTab &&
      !replaced?.members,
    projects:
      !projectsHidden &&
      !replaced?.projects &&
      (overview || (activeTab === "projects" && !navigation.hideProjectsTab)),
  };
}
