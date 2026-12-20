import { beforeEach, expect, mock, test } from "bun:test";
import * as React from "react";
import type { OrganizationPluginAdminSetting } from "@/types";
import type { OrganizationPluginSettingsResult } from "./actions";
import type { PluginRowActions } from "./organization-plugin-helpers";

// Run the section's own handlers and mount effect without a browser or
// a plugin runtime. Each read and mutation is controlled independently.
let slots: unknown[] = [];
let cursor = 0;
let mount: (() => void) | undefined;
mock.module("react", () => ({
  ...React,
  useRef(initial: unknown) {
    const slot = cursor++;
    return (slots[slot] ??= { current: initial });
  },
  useState(initial: unknown) {
    const slot = cursor++;
    if (!(slot in slots)) slots[slot] = initial;
    return [
      slots[slot],
      (value: unknown) => {
        slots[slot] = value;
      },
    ];
  },
  useCallback: (callback: unknown) => callback,
  useMemo: (get: () => unknown) => get(),
  useEffect: (effect: () => void) => {
    mount ??= effect;
  },
}));

const organizationId = "example-club";
const plugin = {
  key: "fixture",
  installed: true,
  enabled: false,
  installedVersion: "1.0.0",
  latestVersion: "1.1.0",
} as OrganizationPluginAdminSetting;
const successes: string[] = [];
const errors: string[] = [];
const writes: unknown[] = [];
const reads: string[] = [];
let read: () => Promise<OrganizationPluginSettingsResult>;
let save: () => Promise<{ success: boolean; error?: string }>;
const write = (params: unknown) => {
  writes.push(params);
  return save();
};

mock.module("./actions", () => ({
  getOrganizationPluginSettings: (id: string) => {
    reads.push(id);
    return read();
  },
  setOrganizationPluginInstallState: write,
  updateOrganizationPluginToLatest: write,
  setOrganizationPluginApplicationRuntime: () => {
    throw Error("unexpected runtime change");
  },
  uninstallOrganizationPlugin: () => {
    throw Error("unexpected uninstall");
  },
}));
mock.module("sonner", () => ({
  toast: {
    success: (message: string) => successes.push(message),
    error: (message: string) => errors.push(message),
  },
}));
mock.module("./usePluginSettingsEditor", () => ({
  usePluginSettingsEditor: () => ({}),
}));
mock.module("./PluginPermanentDeletionDialog", () => ({
  PluginPermanentDeletionDialog: () => null,
}));
const { default: Settings } = await import("./OrganizationPluginSettings");

type Element = React.ReactElement<Record<string, unknown>>;
function nodes(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!React.isValidElement<Record<string, unknown>>(value)) return [];
  return [value, ...nodes(value.props.children)];
}
function render() {
  cursor = 0;
  const tree = nodes(
    Settings({ organizationId, organizationName: "Example Club" }),
  );
  const marketplace = tree.find((node) =>
    Array.isArray(node.props.plugins),
  )!.props;
  return {
    mount,
    actions: marketplace.actions as PluginRowActions,
    plugins: marketplace.plugins as OrganizationPluginAdminSetting[],
    retry: tree.find((node) => node.props.children === "Retry loading plugins"),
    refreshing: tree.find((node) => node.props.children === "Refreshing…"),
  };
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
beforeEach(async () => {
  slots = [];
  mount = undefined;
  successes.length = errors.length = reads.length = writes.length = 0;
  read = async () => ({ plugins: [plugin] });
  save = async () => {
    throw Error("DO_NOT_SHOW_NETWORK_DETAILS");
  };
  render().mount?.();
  await settle();
});

test("the pricing link opens this organization's estimate without loading billing data", () => {
  const section = nodes(
    Settings({ organizationId, organizationName: "Example Club" }),
  ).find((node) => node.props.id === "organization-plugins")!;
  const pricing = nodes(section.props.description).find(
    (node) => node.props.children === "Review plugin prices",
  )!;
  expect(pricing.props.href).toBe(
    `/organization/${organizationId}/billing#plugin-prices`,
  );
  expect(pricing.props.prefetch).toBe(false);
});

for (const kind of ["toggle", "update"] as const) {
  test(`${kind} rejection locks out duplicate writes until authoritative state reloads`, async () => {
    const pending = Promise.withResolvers<OrganizationPluginSettingsResult>();
    read = () => pending.promise;
    const { actions } = render();
    const click = () =>
      kind === "toggle"
        ? actions.onToggle(plugin, true)
        : actions.onUpdate(plugin.key);
    click();
    click();
    await settle();
    expect(render().plugins).toEqual([]);
    expect(render().actions.updatingActionId).toBe(plugin.key + ":" + kind);
    click();
    const current = { ...plugin, enabled: true, installedVersion: "1.1.0" };
    pending.resolve({ plugins: [current] });
    await settle();
    expect(render().plugins).toEqual([current]);
    expect(render().actions.updatingActionId).toBeNull();
    expect(reads).toEqual([organizationId, organizationId]);
    expect(writes).toEqual([
      {
        organizationId,
        pluginKey: plugin.key,
        ...(kind === "toggle" ? { enabled: true } : {}),
      },
    ]);
    expect(successes).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("could not confirm");
    expect(errors[0]).not.toContain("DO_NOT_SHOW");
  });
}

test("a failed recovery read hides stale controls and Retry only reads settings", async () => {
  read = async () => {
    throw Error("no response");
  };
  render().actions.onUpdate(plugin.key);
  await settle();
  const failed = render();
  expect(failed.actions.updatingActionId).toBeNull();
  expect(failed.plugins).toEqual([]);
  const pending = Promise.withResolvers<OrganizationPluginSettingsResult>();
  read = () => pending.promise;
  (failed.retry!.props.onClick as () => void)();
  expect(render().refreshing?.props.disabled).toBe(true);
  pending.resolve({ plugins: [plugin] });
  await settle();
  expect(render().plugins).toEqual([plugin]);
  expect(render().retry).toBeUndefined();
  expect(reads).toHaveLength(3);
  expect(writes).toHaveLength(1);
  expect(successes).toHaveLength(0);
});

test("a denied action clears pending state without a success message", async () => {
  save = async () => ({ success: false, error: "Permission denied" });
  render().actions.onToggle(plugin, true);
  await settle();
  expect(render().actions.updatingActionId).toBeNull();
  expect(errors).toEqual(["Permission denied"]);
  expect(successes).toHaveLength(0);
});

test("a reported write success with a failed settings read cannot confirm stale controls", async () => {
  save = async () => ({ success: true });
  read = async () => ({
    plugins: [{ ...plugin, enabled: true }],
    error: "Unavailable",
  });
  render().actions.onToggle(plugin, true);
  await settle();
  const failed = render();
  expect(failed.actions.updatingActionId).toBeNull();
  expect(failed.plugins).toEqual([]);
  expect(failed.retry).toBeDefined();
  expect(successes).toHaveLength(0);
});

test("success requires a matching authoritative toggle or version", async () => {
  save = async () => ({ success: true });
  render().actions.onToggle(plugin, true);
  await settle();
  expect(successes).toHaveLength(0);
  expect(errors[0]).toContain("verify");
  read = async () => ({
    plugins: [{ ...plugin, enabled: true, installedVersion: "1.1.0" }],
  });
  render().actions.onUpdate(plugin.key);
  await settle();
  expect(successes).toEqual(["Plugin updated to latest version"]);
  expect(render().actions.updatingActionId).toBeNull();
});
