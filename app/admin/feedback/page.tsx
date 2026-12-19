import { getAllFeedback } from "../actions";
import { FeedbackTab } from "../components/FeedbackTab";
import { PageHeader } from "@/components/layout/PageHeader";
import { AdminLoadError, AdminPage } from "../components/AdminPage";

export const metadata = {
  title: "Admin feedback",
  description: "User feedback and suggestions",
};

export default async function FeedbackPage() {
  const initial = await getAllFeedback();

  if ("error" in initial) {
    return (
      <AdminPage>
        <PageHeader title="User feedback" />
        <AdminLoadError
          title="Error loading feedback"
          message={initial.error}
        />
      </AdminPage>
    );
  }

  return (
    <AdminPage>
      <PageHeader
        title="User feedback"
        description="Review ideas, issues and private ratings. Your decisions stay in the admin queue."
      />
      <FeedbackTab initial={initial} />
    </AdminPage>
  );
}
