import { describe, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));

import { describePluginDataAccess } from "./plugin-access-description";
const { buildOrganizationPluginAdminSettings } =
  await import("./organization-plugin-settings");

const catalog = [
  {
    key: "contract-plugin",
    name: "Contract plugin",
    description: null,
    visibility: "global" as const,
    is_active: true,
    latest_version: "1.1.0",
    force_update_version: null,
    code_repository: null,
    code_reference: null,
    private_codebase: true,
    updated_at: null,
  },
];

const installs = [
  {
    plugin_key: "contract-plugin",
    enabled: true,
    installed_version: "1.0.0",
    configuration: {},
  },
];

function runtimePlugin(version: string) {
  return {
    key: "contract-plugin",
    navLabel: "Contract plugin",
    version,
    supportedInstallContracts: { minimum: "1.0.0", maximum: version },
    minimumRole: "member" as const,
  };
}

describe("organization plugin update deployment truth", () => {
  test("archived reference code stays out of offerings even if old catalog access is active", () => {
    const paused = {
      ...catalog[0],
      key: "dv-speech-debate",
      visibility: "private" as const,
      is_active: true,
    };
    expect(
      buildOrganizationPluginAdminSettings({
        catalog: [paused],
        entitlements: [
          {
            plugin_key: paused.key,
            status: "active",
            starts_at: null,
            ends_at: null,
            is_forced: true,
          },
        ],
        installs: [{ ...installs[0], plugin_key: paused.key }],
        runtimePlugins: [{ ...runtimePlugin("1.1.0"), key: paused.key }],
      }),
    ).toEqual([]);
  });

  test("a catalog release is pending while the serving deployment has older code", () => {
    const [plugin] = buildOrganizationPluginAdminSettings({
      catalog,
      entitlements: [],
      installs,
      runtimePlugins: [runtimePlugin("1.0.0")],
    });

    expect(plugin.updateAvailable).toBe(true);
    expect(plugin.availableInRuntime).toBe(true);
    expect(plugin.updateDeployedInRuntime).toBe(false);
  });

  test("an update becomes installable only when the serving runtime matches the target", () => {
    const [plugin] = buildOrganizationPluginAdminSettings({
      catalog,
      entitlements: [],
      installs,
      runtimePlugins: [runtimePlugin("1.1.0")],
    });

    expect(plugin.updateAvailable).toBe(true);
    expect(plugin.updateDeployedInRuntime).toBe(true);
    expect(plugin.blockedReason).toBeNull();
  });
});

test("a private catalog entry belongs only to its granted organizations or existing installs", () => {
  const settings = {
    catalog: [{ ...catalog[0], visibility: "private" as const }],
    installs: [],
    entitlements: [],
    runtimePlugins: [runtimePlugin("1.1.0")],
  };
  expect(buildOrganizationPluginAdminSettings(settings)).toEqual([]);
  const inactive = {
    ...settings,
    entitlements: [
      {
        plugin_key: "contract-plugin",
        status: "active" as const,
        starts_at: null,
        ends_at: "2022-01-01T00:00:00Z",
        is_forced: false,
      },
    ],
  };
  expect(buildOrganizationPluginAdminSettings(inactive)).toEqual([]);
  const [retained] = buildOrganizationPluginAdminSettings({
    ...inactive,
    installs,
  });
  expect(retained.entitled).toBe(false);
  expect(retained.installed).toBe(true);
  expect(retained.blockedReason).toBeTruthy();
  const [authorized] = buildOrganizationPluginAdminSettings({
    ...settings,
    entitlements: [{ ...inactive.entitlements[0], ends_at: null }],
  });
  expect(authorized.entitled).toBe(true);
});

test("permissions explain access, sensitivity and storage without exposing internal identifiers", () => {
  const declaration = {
    purpose: "Review applications",
    schema: "plugin_data",
    relation: "internal_ledger",
    access: "server-only" as const,
    containsPersonalData: true,
    containsSensitiveData: true,
  };
  const messages = describePluginDataAccess({
    dataAccess: [declaration, { ...declaration, relation: "second_copy" }],
    storageAccess: [
      {
        bucket: "internal_documents",
        pathPattern: "internal_files/*",
        access: "staff-only",
        purpose: "Review receipts",
      },
    ],
  });
  expect(messages).toEqual([
    "Review applications (Server only, personal data, sensitive data)",
    "Review receipts (Staff only)",
  ]);
  expect(
    describePluginDataAccess({ dataScope: ["some.private_table"] }).join(),
  ).not.toContain("private_table");
});
