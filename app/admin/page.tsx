import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { checkSuperAdmin } from "./actions";
import { PageHeader } from "@/components/layout/PageHeader";
import { AdminLoadError, AdminPage } from "./components/AdminPage";
import { OverviewTab } from "./components/OverviewTab";
import { ProjectScheduleHealth } from "./components/ProjectScheduleHealth";
import { readProjectScheduleHealth } from "./server/project-schedule-health-read";
import { readLandingDemoMode } from "@/lib/home/landing-demo-mode";
import { OverviewRefresh } from "./components/OverviewRefresh";
import { LandingDemoControl } from "./components/LandingDemoControl";
import { readAdminQueueSnapshot } from "./server/queue-snapshot";

export const metadata = {
  title: "Admin overview",
  description: "Review applications, feedback and content moderation queues",
};

export default async function AdminOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId) redirect("/not-found");

  // Existing inbox rows and older database writers still send these links.
  const tab = (await searchParams).tab;
  if (tab === "trusted-members") redirect("/admin/trusted-members");
  if (tab === "reports") redirect("/admin/moderation");
  if (tab === "flagged") redirect("/admin/moderation?queue=flagged");

  const [queues, scheduleHealth, landingDemoMode] = await Promise.all([
    readAdminQueueSnapshot(userId),
    readProjectScheduleHealth(userId),
    readLandingDemoMode(),
  ]);
  const version = randomUUID();
  const refreshControl = (
    <OverviewRefresh
      version={version}
      readAt={queues.data ? new Date().toISOString() : null}
    />
  );
  // Refresh even when the new authoritative value equals an older snapshot.
  const landingControl = (
    <LandingDemoControl
      readVersion={version}
      enabled={landingDemoMode.enabled}
    />
  );

  if (!queues.data) {
    return (
      <AdminPage>
        <PageHeader title="Admin overview" meta={refreshControl} />
        {landingControl}
        <AdminLoadError
          title="Error loading admin data"
          message={queues.error}
        />
        <ProjectScheduleHealth result={scheduleHealth} />
      </AdminPage>
    );
  }
  return (
    <>
      <OverviewTab
        snapshot={queues.data}
        afterHeader={landingControl}
        refreshControl={refreshControl}
      />
      <div className="mx-auto w-full max-w-screen-2xl px-4 pb-8 sm:px-6">
        <ProjectScheduleHealth result={scheduleHealth} />
      </div>
    </>
  );
}
