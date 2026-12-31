import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { projectMetadata } from "@/lib/i18n/public-metadata";
import { ProjectsPageContent } from "@/app/projects/ProjectsPageContent";
import { routeLocale, type LanguagePageProps } from "../route-locale";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: LanguagePageProps) {
  return projectMetadata[await routeLocale(params)];
}

export default async function LocalizedProjects({ params }: LanguagePageProps) {
  const locale = await routeLocale(params);
  const { user } = await getAuthUser();
  if (user) redirect("/projects");
  return <ProjectsPageContent locale={locale} />;
}
