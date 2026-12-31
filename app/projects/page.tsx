import { projectMetadata } from "@/lib/i18n/public-metadata";
import type { Metadata } from "next";

import { getAuthUser } from "@/lib/supabase/auth-helpers";

import { ProjectsPageContent } from "./ProjectsPageContent";
import UserProjects from "./UserProjects";

export async function generateMetadata(): Promise<Metadata> {
  const { user } = await getAuthUser();
  if (user) {
    return {
      title: "My Projects",
      robots: { index: false, follow: false },
      description: "Manage and view your volunteer projects.",
    };
  }
  return projectMetadata.en;
}

export default async function ProjectsPage() {
  const { user } = await getAuthUser();
  if (user) {
    return <UserProjects />;
  }
  return <ProjectsPageContent locale="en" />;
}
