import type { Metadata } from "next";
import { cache } from "react";
import { SignupsClient, SignupReadError } from "./SignupsClient";
import { getOrganizerSignupsWithWaiverStatus } from "./actions";

const readRoster = cache(getOrganizerSignupsWithWaiverStatus);
type RouteProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ contact?: string }>;
};

export async function generateMetadata({
  params,
}: Pick<RouteProps, "params">): Promise<Metadata> {
  const { id } = await params;
  const { project } = await readRoster(id);
  return {
    title: project ? "Signups — " + project.title : "Project Signups",
    description: "Review volunteer signups for this project.",
    robots: { index: false, follow: false },
  };
}

export default async function SignupsPage({
  params,
  searchParams,
}: RouteProps) {
  const [{ id }, { contact }] = await Promise.all([params, searchParams]);
  const result = await readRoster(id);
  if (!result.project)
    return <SignupReadError projectId={id} message={result.error} />;
  return (
    <SignupsClient
      key={id}
      project={result.project}
      signups={result.signups}
      initialContact={contact === "1"}
    />
  );
}
