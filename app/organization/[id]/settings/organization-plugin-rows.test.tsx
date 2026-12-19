import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { samplePlugin as plugin } from "@/tests/support/organization-plugin-fixture";

import { getPluginStatus, pluginCatalog } from "./organization-plugin-status";
import type { PluginRowActions } from "./organization-plugin-helpers";
import {
  AvailablePluginRow,
  InstalledPluginRow,
} from "./OrganizationPluginRows";

const actions: PluginRowActions = {
  updatingActionId: null,
  onToggle: () => {},
  onRequestAction: () => {},
  onRequestDataDeletion: () => {},
  onUpdate: () => {},
  handleApplicationRuntime: () => {},
  onConfigure: () => {},
};

test("an installed plugin row exposes the enable switch, configure, update and the overflow menu", () => {
  const html = renderToStaticMarkup(
    <InstalledPluginRow plugin={plugin} actions={actions} />,
  );
  expect(html).toContain("Fictional plugin");
  expect(html).toContain('aria-label="Disable Fictional plugin"');
  expect(html).toContain('role="switch"');
  expect(html).toContain("Configure");
  expect(html).toContain("Update");
  expect(html).toContain('aria-label="More actions for Fictional plugin"');
});

test("privately managed settings offer a support contact instead of a disabled editor", () => {
  const html = renderToStaticMarkup(
    <InstalledPluginRow
      plugin={{ ...plugin, visibility: "private", privateCodebase: true }}
      actions={actions}
    />,
  );
  expect(html).not.toContain("Configure");
  expect(html).toContain("mailto:support@lets-assist.com");
  expect(html).toContain("Email support about settings");
  expect(html).toContain('aria-label="Disable Fictional plugin"');
});

test("a forced plugin cannot be switched off from its row", () => {
  const html = renderToStaticMarkup(
    <InstalledPluginRow
      plugin={{ ...plugin, isForced: true }}
      actions={actions}
    />,
  );
  expect(html).toContain("Forced");
  expect(html).toMatch(/role="switch"[^>]*(data-disabled|disabled)/u);
});

test("an available plugin row offers install and counts its permissions", () => {
  const html = renderToStaticMarkup(
    <AvailablePluginRow
      plugin={{ ...plugin, installed: false, enabled: false }}
      actions={actions}
    />,
  );
  expect(html).toContain("Install");
  expect(html).toContain("1 permission");
  expect(html).not.toContain("Delete retained data");
});

test("a pending package or missing grant never appears in the installable list", () => {
  const candidate = {
    ...plugin,
    installed: false,
    enabled: false,
    installedVersion: null,
  };
  const staged = {
    ...candidate,
    key: "staged",
    updateDeployedInRuntime: false,
  };
  const restricted = { ...candidate, key: "private", entitled: false };
  const classified = pluginCatalog([candidate, staged, restricted, plugin]);
  expect(classified.available).toEqual([candidate]);
  expect(classified.unavailable).toEqual([staged, restricted]);
  expect(classified.installed).toEqual([plugin]);
  const html = renderToStaticMarkup(
    <AvailablePluginRow plugin={staged} actions={actions} />,
  );
  expect(html).toContain("Waiting for a platform update");
  expect(html).toMatch(/<button[^>]+disabled/u);
});

test("application-only updates count once and never imply a working deployment", () => {
  const changed = {
    ...plugin,
    updateAvailable: false,
    applicationRuntime: {
      environment: "development" as const,
      enabled: true,
      version: "2.0.0",
      selectedVersion: "2.0.0",
      availableVersion: "2.1.0",
      deploymentHealthy: false,
      deploymentUrl: null,
      healthReportedAt: null,
      canEnable: false,
    },
  };
  expect(pluginCatalog([changed]).updates).toEqual([changed]);
  expect(getPluginStatus(changed).canEnableApplication).toBe(false);
  const both = { ...changed, updateAvailable: true };
  expect(pluginCatalog([both]).updates).toHaveLength(1);
  const html = renderToStaticMarkup(
    <InstalledPluginRow plugin={changed} actions={actions} />,
  );
  expect(html).toContain("Application selected");
  expect(html).toContain("Update application 2.1.0");
  expect(html).toContain("Waiting for health check");
  expect(html).not.toContain("Application active");
});

test("features, permission labels and human data purposes are searchable and inspectable", () => {
  const candidate = {
    ...plugin,
    capabilityHighlights: ["Plan interviews"],
    dataAccessPurposes: ["Contact applicants"],
    dataAccess: ["Contact applicants (staff only)"],
  };
  expect(pluginCatalog([candidate], "applicants interviews").all).toEqual([
    candidate,
  ]);
  expect(pluginCatalog([candidate], "Read member list").all).toEqual([
    candidate,
  ]);
  expect(pluginCatalog([candidate], "interviews (Staff only)").all).toEqual([
    candidate,
  ]);
  expect(pluginCatalog([candidate], "other").all).toEqual([]);
  const html = renderToStaticMarkup(
    <InstalledPluginRow plugin={candidate} actions={actions} />,
  );
  expect(html).toContain("Plan interviews");
  expect(html).toContain("Read member list");
  expect(html).toContain("Contact applicants (staff only)");
});

test("a blocked plugin can still receive the update it requires, without offering an unusable switch", () => {
  const blocked = {
    ...plugin,
    enabled: false,
    blockedReason: "Update required.",
    forceUpdateRequired: true,
  };
  expect(getPluginStatus(blocked)).toMatchObject({
    canUpdate: true,
    canToggle: false,
    canInstall: false,
    canConfigure: false,
  });
  expect(getPluginStatus({ ...blocked, entitled: false })).toMatchObject({
    canUpdate: false,
    canToggle: false,
    canUninstall: false,
  });
});

test("other pending changes disable this row too", () => {
  const html = renderToStaticMarkup(
    <InstalledPluginRow
      plugin={plugin}
      actions={{ ...actions, updatingActionId: "other:update" }}
    />,
  );
  expect(html).toMatch(/role="switch"[^>]*(data-disabled|disabled)/u);
  const buttons = html.match(/<button[^>]+>/gu) ?? [];
  expect(buttons.length).toBeGreaterThan(2);
  for (const button of buttons) expect(button).toContain("disabled");
});
