"use client";

import { createContext, useContext } from "react";

/** Sample projects have no real routes. Only the public demo supplies this
 * navigation. It never grants access to a real project or organization. */
export const OrganizationPreview = createContext<{
  tab: string;
  selectTab: (value: string) => void;
  viewAllProjects: () => void;
  projectsPanel: (panel: HTMLDivElement | null) => void;
  openProject: (id: string) => void;
} | null>(null);

export function useOrganizationPreview() {
  return useContext(OrganizationPreview);
}
