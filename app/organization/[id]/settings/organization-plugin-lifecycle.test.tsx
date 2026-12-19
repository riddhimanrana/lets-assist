import { beforeEach, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { installMinimalDom } from "@/tests/support/minimal-dom";
import { samplePlugin } from "@/tests/support/organization-plugin-fixture";
import type { OrganizationPluginAdminSetting } from "@/types";
import type { PluginRowActions } from "./organization-plugin-helpers";
import type { OrganizationPluginActionDialog } from "./OrganizationPluginActionDialog";
import type { OrganizationPluginMarketplaceDialog } from "./OrganizationPluginMarketplaceDialog";
import type { OrganizationPluginSettingsResult } from "./actions";

type Response = { success: boolean; error?: string; changed?: boolean };
type RuntimeInput = Parameters<
  typeof import("./actions").setOrganizationPluginApplicationRuntime
>[0];
const notices: string[] = [];
const writes: string[] = [];
const reads: string[] = [];
const runtimeRequests: RuntimeInput[] = [];
let nextWrite: () => Promise<Response>;
let read: (id: string) => Promise<OrganizationPluginSettingsResult>;
let actions: PluginRowActions;
let offered: OrganizationPluginAdminSetting[];
let confirmation: ComponentProps<typeof OrganizationPluginActionDialog>;
const { document } = installMinimalDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

mock.module("sonner", () => ({
  toast: {
    error: (message: string) => notices.push("error " + message),
    success: (message: string) => notices.push("success " + message),
  },
}));
function write(name: string) {
  writes.push(name);
  return nextWrite();
}
mock.module("./actions", () => ({
  getOrganizationPluginSettings: (id: string) => {
    reads.push(id);
    return read(id);
  },
  setOrganizationPluginInstallState: () => write("toggle"),
  updateOrganizationPluginToLatest: () => write("update"),
  uninstallOrganizationPlugin: () => write("uninstall"),
  updateOrganizationPluginConfiguration: () => write("configure"),
  setOrganizationPluginApplicationRuntime: (input: RuntimeInput) => {
    runtimeRequests.push(input);
    return write("application");
  },
}));

// Exercise the real controller. Only dialog presentation and transport are faked.
mock.module("@/components/layout/SettingsSection", () => ({
  SettingsSection: () => null,
}));
mock.module("./OrganizationPluginMarketplaceDialog", () => ({
  OrganizationPluginMarketplaceDialog: (
    props: ComponentProps<typeof OrganizationPluginMarketplaceDialog>,
  ) => {
    actions = props.actions;
    offered = props.plugins;
    return null;
  },
}));
mock.module("./OrganizationPluginActionDialog", () => ({
  OrganizationPluginActionDialog: (
    props: ComponentProps<typeof OrganizationPluginActionDialog>,
  ) => {
    confirmation = props;
    return null;
  },
}));
mock.module("./OrganizationPluginConfigDialog", () => ({
  OrganizationPluginConfigDialog: () => null,
}));
mock.module("./PluginPermanentDeletionDialog", () => ({
  PluginPermanentDeletionDialog: () => null,
}));
const { default: Settings } = await import("./OrganizationPluginSettings");

beforeEach(() => {
  notices.length = writes.length = reads.length = runtimeRequests.length = 0;
  nextWrite = async () => ({ success: true });
  read = async () => ({ plugins: [samplePlugin] });
});

async function mounted(
  check: (go: (id: string) => Promise<void>) => Promise<void>,
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const go = async (id: string) => {
    await act(async () =>
      root.render(<Settings organizationId={id} organizationName="Example" />),
    );
  };
  try {
    await go("first");
    await check(go);
  } finally {
    await act(() => root.unmount());
  }
}

test("a double click submits one request, an interrupted response reloads once, and retry is manual", async () => {
  await mounted(async () => {
    let reject!: (error: Error) => void;
    nextWrite = () =>
      new Promise<Response>((_, fail) => {
        reject = fail;
      });
    await act(() => {
      actions.onToggle(samplePlugin, false);
      actions.onToggle(samplePlugin, false);
      actions.onUpdate(samplePlugin.key);
    });
    expect(writes).toEqual(["toggle"]);
    expect(actions.updatingActionId).toBe(samplePlugin.key + ":toggle");
    await act(async () => reject(new Error("offline")));
    expect(actions.updatingActionId).toBeNull();
    expect(reads).toEqual(["first", "first"]);
    expect(writes).toEqual(["toggle"]);
    expect(notices[0]).toContain("Could not confirm");
    nextWrite = async () => ({ success: false, error: "Access changed" });
    await act(async () => actions.onUpdate(samplePlugin.key));
    expect(notices.at(-1)).toBe("error Access changed");
    expect(actions.updatingActionId).toBeNull();
    nextWrite = async () => ({ success: true });
    await act(async () => actions.onUpdate(samplePlugin.key));
    expect(writes).toEqual(["toggle", "update", "update"]);
    expect(reads).toHaveLength(3);
    expect(notices.at(-1)).toBe("success Fictional plugin updated");
  });
});

test("the same runtime transition keeps its request id after a lost response, then discards it on confirmation", async () => {
  const application: OrganizationPluginAdminSetting = {
    ...samplePlugin,
    applicationRuntime: {
      environment: "development",
      enabled: true,
      selectedVersion: "2.0.0",
      version: "2.0.0",
      availableVersion: "2.1.0",
      canEnable: true,
      deploymentHealthy: true,
      deploymentUrl: null,
      healthReportedAt: null,
    },
  };
  read = async () => ({ plugins: [application] });
  await mounted(async () => {
    nextWrite = async () => {
      throw new Error("lost response");
    };
    await act(async () => actions.handleApplicationRuntime(application, true));
    nextWrite = async () => ({ success: true });
    await act(async () => actions.handleApplicationRuntime(application, true));
    expect(runtimeRequests).toHaveLength(2);
    expect(runtimeRequests[0]).toMatchObject({
      organizationId: "first",
      enabled: true,
      expectedEnabled: true,
      expectedVersion: "2.0.0",
      targetVersion: "2.1.0",
    });
    expect(runtimeRequests[0].requestId).toBeTruthy();
    expect(runtimeRequests[1].requestId).toBe(runtimeRequests[0].requestId);
    await act(async () => actions.handleApplicationRuntime(application, true));
    expect(runtimeRequests[2].requestId).not.toBe(runtimeRequests[1].requestId);
  });
});

test("a switch of organizations drops old results, pending consent and blocked actions", async () => {
  let resolve!: (response: OrganizationPluginSettingsResult) => void;
  read = (id) =>
    id === "first"
      ? new Promise((done) => {
          resolve = done;
        })
      : Promise.resolve({ plugins: [{ ...samplePlugin, name: id }] });
  await mounted(async (go) => {
    await go("second");
    await act(async () => resolve({ plugins: [samplePlugin] }));
    expect(offered.map((plugin) => plugin.name)).toEqual(["second"]);
    const candidate = { ...samplePlugin, installed: false, enabled: false };
    await act(() => actions.onRequestAction(candidate, "install"));
    await act(async () => confirmation.onConfirm());
    expect(writes).toEqual([]);
    await act(() => confirmation.onInstallConsentChange(true));
    expect(confirmation.installConsentChecked).toBe(true);
    await go("third");
    expect(confirmation.confirmation).toBeNull();
    expect(confirmation.installConsentChecked).toBe(false);
    await act(() =>
      actions.onRequestAction({ ...candidate, entitled: false }, "install"),
    );
    await act(() => confirmation.onInstallConsentChange(true));
    await act(async () => confirmation.onConfirm());
    expect(writes).toEqual([]);
  });
});

test("an acknowledged uninstall replay is reported as already uninstalled", async () => {
  nextWrite = async () => ({ success: true, changed: false });
  await mounted(async () => {
    await act(() => actions.onRequestAction(samplePlugin, "uninstall"));
    await act(async () => confirmation.onConfirm());
    expect(writes).toEqual(["uninstall"]);
    expect(confirmation.confirmation).toBeNull();
    expect(notices.at(-1)).toContain("was already uninstalled");
  });
});
