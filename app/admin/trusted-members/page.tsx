import { firstPendingPage } from "@/lib/admin/trusted-applications";
import { redirect } from "next/navigation";
import { checkSuperAdmin, getTrustedMemberApplications } from "../actions";
import { TrustedMembersTab } from "../components/TrustedMembersTab";
import { PageHeader } from "@/components/layout/PageHeader";
import { AdminLoadError, AdminPage } from "../components/AdminPage";

export const metadata = {
  title: "Admin trusted members",
  description: "Manage trusted member applications",
};

export default async function TrustedMembersPage() {
  const { isAdmin } = await checkSuperAdmin();

  if (!isAdmin) {
    redirect("/not-found");
  }

  const result = await getTrustedMemberApplications(firstPendingPage);

  if (!result.data) {
    return (
      <AdminPage>
        <PageHeader title="Trusted members" />
        <AdminLoadError
          title="Error loading applications"
          message={result.error}
        />
      </AdminPage>
    );
  }

  return (
    <AdminPage>
      <TrustedMembersTab initial={result} />
    </AdminPage>
  );
}
