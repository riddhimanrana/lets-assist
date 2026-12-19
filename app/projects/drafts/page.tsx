import { safeConsole } from "@/lib/safe-console";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import DraftsClient from "./DraftsClient";
import { readDraftLibrary } from "./library";
export const metadata = {
  title: "My Drafts | Let's Assist",
  description: "View and manage your draft volunteering projects",
};

export default async function DraftsPage() {
  const supabase = await createClient();

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    redirect("/login?redirect=/projects/drafts");
  }

  const drafts = await readDraftLibrary(supabase, user.id);
  if (!drafts) {
    safeConsole.error("Could not load the draft library.");
    return (
      <div className="mx-auto grid w-full max-w-4xl gap-6 px-4 py-8 sm:px-6">
        <PageHeader
          title="My drafts"
          description="Projects you've started but haven't published yet"
        />
        <ReadLoadError title="We couldn't load your drafts" />
      </div>
    );
  }

  return <DraftsClient drafts={drafts} />;
}
