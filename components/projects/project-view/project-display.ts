import { formatSpotsLeft } from "@/lib/projects/availability";
import { formatShiftStart } from "@/lib/projects/project-shifts";
import type { DiscoveredProject } from "./types";

export const formatSpots = formatSpotsLeft;

export function formatDateDisplay(project: DiscoveredProject) {
  const { start, days } = project.discovery;
  const label = formatShiftStart(start, project.project_timezone || "UTC");
  return days > 1
    ? `${label} +${days - 1} more ${days === 2 ? "day" : "days"}`
    : label;
}

export const getRemainingSpots = (project: DiscoveredProject) =>
  project.discovery.spots;

export const getProjectCreator = (project: DiscoveredProject) => {
  if (project.organization) return project.organization.name || "Organization";
  if (project.organization_id && project.organizations) {
    return project.organizations.name || "Organization";
  }
  return project.profiles?.full_name || "Anonymous";
};

export const getCreatorAvatarUrl = (project: DiscoveredProject) => {
  if (project.organization) return project.organization.logo_url;
  if (project.organization_id && project.organizations) {
    return project.organizations.logo_url;
  }
  return project.profiles?.avatar_url;
};

export const isOrganizationVerified = (project: DiscoveredProject) => {
  if (project.organization) return project.organization.verified || false;
  if (project.organization_id && project.organizations) {
    return project.organizations.verified || false;
  }
  return false;
};
