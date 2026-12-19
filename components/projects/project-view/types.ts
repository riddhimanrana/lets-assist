import type { ProjectWithSignups } from "../project-feed/types";

export type DiscoveredProject = ProjectWithSignups & {
  discovery: { spots: number; start: Date; end: Date; days: number };
};

export const PROJECT_VIEW_STORAGE_KEY = "preferred-project-view";
export const VALID_PROJECT_VIEWS = ["card", "list", "table", "map"] as const;

export type ValidProjectView = (typeof VALID_PROJECT_VIEWS)[number];

export type ProjectViewToggleProps = {
  projects: DiscoveredProject[];
  onVolunteerSortChange?: (sort: "asc" | "desc" | undefined) => void;
  volunteerSort?: "asc" | "desc" | undefined;
  view: ValidProjectView;
};
