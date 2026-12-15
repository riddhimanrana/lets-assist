import { redirect } from "next/navigation";

import { AdminLoadError, AdminPage } from "@/app/admin/components/AdminPage";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import PluginControlPlane from "./PluginControlPlane";
import { getPluginControlPlaneData } from "./server/query";

export const metadata = {
  title: "Admin plugins",
  description: "Install, update, and monitor organization plugins.",
};

export default async function AdminPluginsPage() {
  const data = await getPluginControlPlaneData();
  if (data.unauthorized) {
    redirect("/not-found");
  }

  if (data.error) {
    return (
      <AdminPage>
        <PageHeader title="Plugins" />
        <AdminLoadError
          title="Unable to load plugin control data."
          message={data.error}
        />
      </AdminPage>
    );
  }

  return (
    <AdminPage>
      {data.warning ? (
        <Alert variant="warning">
          <AlertTitle>Plugin checks</AlertTitle>
          <AlertDescription>{data.warning}</AlertDescription>
        </Alert>
      ) : null}

      <PluginControlPlane data={data} />
    </AdminPage>
  );
}
