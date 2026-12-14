import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { checkSuperAdmin } from "../actions";
import { AdminLoadError, AdminPage } from "../components/AdminPage";
import { readAdminQueueSnapshot } from "../server/queue-snapshot";
import { readModerationPage } from "./server/queue-page";
import ModerationDashboard from "./ModerationDashboardWrapper";

export const metadata = {
  title: "Admin moderation",
  description: "Platform-wide content moderation dashboard",
};

export default async function AdminModerationPage({
  searchParams,
}: {
  searchParams: Promise<{ queue?: string | string[] }>;
}) {
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId) redirect("/not-found");

  const { queue } = await searchParams;
  const tab = queue === "flagged" ? "flagged" : "reports";
  const filter =
    queue === "under_review" || queue === "escalated" ? queue : "pending";
  const [summary, flags, reports] = await Promise.all([
    readAdminQueueSnapshot(userId),
    readModerationPage(userId, "flags", "pending", 0),
    readModerationPage(userId, "reports", filter, 0),
  ]);

  if (!summary.data || !flags.data || !reports.data) {
    return (
      <AdminPage>
        <PageHeader title="Content moderation" />
        <AdminLoadError
          title="Error loading moderation data"
          message={summary.error || flags.error || reports.error}
        />
      </AdminPage>
    );
  }
  return (
    <ModerationDashboard
      key={tab + filter}
      initialTab={tab}
      initialReportFilter={filter}
      initialStats={summary.data.moderation}
      initialFlagged={flags.data}
      moreFlags={flags.hasMore}
      initialReports={reports.data}
      moreReports={reports.hasMore}
      initialReportsStats={summary.data.reports}
    />
  );
}
