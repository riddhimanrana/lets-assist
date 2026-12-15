import { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { getCurrentUserProjectPermissions, getProject } from "../actions";
import EditProjectClient from "./EditProjectClient";

type Props = {
  params: Promise<{ id: string }>;
};

// Shared only by metadata and the page in this request.
const readProject = cache(getProject);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const { project } = await readProject(id);
  const title = project ? `Edit ${project.title}` : "Edit Project";

  return {
    title,
    description: project
      ? `Update details and settings for ${project.title}.`
      : "Update project details and settings.",
  };
}

export default async function EditProjectPage({
  params,
}: Props): Promise<React.ReactElement> {
  const { id } = await params;
  const [{ project, error }, { canManageProject }] = await Promise.all([
    readProject(id),
    getCurrentUserProjectPermissions(id),
  ]);

  if (error || !project || !canManageProject) {
    notFound();
  }

  return <EditProjectClient project={project} />;
}
