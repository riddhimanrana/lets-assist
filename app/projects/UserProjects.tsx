import Link from "next/link";
import { redirect } from "next/navigation";
import { Compass, FilePenLine, Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { buttonVariants } from "@/components/ui/button-variants";
import { createClient } from "@/lib/supabase/server";
import {
  projectPageViewer,
  readPersonalProjects,
} from "./personal-project-read";
import { MyProjectsWorkspace } from "./MyProjectsWorkspace";

export default async function UserProjects({ tab }: { tab?: string } = {}) {
  const { user } = await projectPageViewer();
  if (!user) redirect("/login");
  const projects = await readPersonalProjects(await createClient(), user.id);
  return (
    <div className="mx-auto min-h-screen w-full max-w-6xl px-4 py-8 sm:px-6">
      <PageHeader
        title="My projects"
        description="See your next shift or manage a project you created."
        actions={
          <nav
            aria-label="Project shortcuts"
            className="flex flex-wrap items-center gap-2"
          >
            <Link
              href="/home"
              className={buttonVariants({ variant: "outline" })}
            >
              <Compass data-icon="inline-start" />
              Browse projects
            </Link>
            <Link
              href="/projects/drafts"
              className={buttonVariants({ variant: "outline" })}
            >
              <FilePenLine data-icon="inline-start" />
              Drafts
            </Link>
            <Link href="/projects/create" className={buttonVariants()}>
              <Plus data-icon="inline-start" />
              Create project
            </Link>
          </nav>
        }
      />
      <MyProjectsWorkspace
        key={user.id}
        initialTab={
          tab === "created" || tab === "volunteering" ? tab : undefined
        }
        {...projects}
      />
    </div>
  );
}
