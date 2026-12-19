import type { Metadata } from "next";
import Link from "next/link";
import { Building2, Plus } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { ProjectsInfiniteScroll } from "@/components/projects/ProjectsInfiniteScroll";
import { buttonVariants } from "@/components/ui/button-variants";
import { projectPageViewer } from "./personal-project-read";

import UserProjects from "./UserProjects";

export async function generateMetadata(): Promise<Metadata> {
  const { user } = await projectPageViewer();
  if (user) {
    return {
      title: "My Projects",
      description: "Manage and view your volunteer projects.",
    };
  } else {
    return {
      title: "Volunteer Projects",
      description:
        "Find volunteer shifts by date, location or organization. See open spots and choose a time that fits.",
    };
  }
}

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { user } = await projectPageViewer();
  if (user) {
    return <UserProjects tab={(await searchParams).tab} />;
  }
  return (
    <div className="mx-auto min-h-screen w-full max-w-screen-2xl px-4 py-6 sm:px-6 sm:py-8">
      <PageHeader
        title="Find a volunteer shift"
        description="Search by project, place or organization. Choose a date to see shifts with room for you."
        className="mb-5"
        actions={
          <nav
            aria-label="Ways to get started"
            className="flex flex-wrap items-center gap-2"
          >
            <Link
              href="/organization"
              className={buttonVariants({ variant: "outline" })}
            >
              <Building2 data-icon="inline-start" /> Explore groups
            </Link>
            <Link
              href="/signup?redirect=%2Fprojects%2Fcreate"
              className={buttonVariants()}
            >
              <Plus data-icon="inline-start" /> Create a project
            </Link>
          </nav>
        }
      />
      <section
        id="open-projects"
        aria-label="Open public projects"
        className="scroll-mt-24"
      >
        <ProjectsInfiniteScroll />
      </section>
      <aside className="text-muted-foreground mt-8 flex flex-wrap items-center justify-between gap-3 border-t pt-5 text-sm">
        <p>Have a private invitation? Open the link your organizer sent you.</p>
        <Link
          className="text-foreground inline-flex min-h-10 items-center font-medium underline underline-offset-4"
          href="/signup"
        >
          Create a volunteer account
        </Link>
      </aside>
    </div>
  );
}
