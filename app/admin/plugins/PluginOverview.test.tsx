import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { PluginControlPlaneData } from "./actions";
import PluginOverview from "./PluginOverview";

function overview(selection: boolean | null, healthy: boolean | null) {
  const data: PluginControlPlaneData = {
    entitlements: [],
    dataBoundaries: [],
    organizations: [],
    plugins: [
      {
        key: "test",
        name: "Fictional",
        description: null,
        visibility: "private",
        is_active: true,
        latest_version: "1.0.0",
        force_update_version: null,
        code_repository: null,
        code_reference: null,
        private_codebase: true,
        updated_at: "2026-12-15T00:00:00Z",
        installed_count: 1,
        force_pending_count: 0,
      },
    ],
    runtimeProfiles: [],
    installRuntimes: [
      {
        plugin_key: "test",
        organization_id: "fixture",
        organization_name: "Fictional chapter",
        installed_version: "1.0.0",
        desired_version: null,
        update_policy: "manual",
        application_environment: null,
        application_version: null,
        deployment_id: null,
        enabled: true,
        application_enabled: selection,
        deployment_healthy: healthy,
      },
    ],
  };
  return renderToStaticMarkup(
    <PluginOverview
      data={data}
      onEditPlugin={() => {}}
      onOpenAccess={() => {}}
    />,
  );
}

test("an unknown selection cannot appear as a healthy deployment or a confirmed zero", () => {
  const missing = overview(null, null);
  expect(missing).toContain("1 unknown");
  expect(missing).toContain("Selection unavailable");
  expect(missing).not.toContain("Selected deployments are healthy");
});
test("deployment failures and missing observations have distinct labels", () => {
  expect(overview(true, null)).toContain("Health unavailable");
  expect(overview(true, false)).toContain("Check the selected deployment");
  expect(overview(true, true)).toContain("Selected deployments are healthy");
  expect(overview(false, null)).not.toContain("Health unavailable");
});
