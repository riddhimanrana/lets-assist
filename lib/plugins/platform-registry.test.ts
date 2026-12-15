import { expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PlatformSurfaceContext } from "@/types";

const calls: PlatformSurfaceContext[] = [];
const feed = async (input: PlatformSurfaceContext) => {
  calls.push(input);
  return [{ title: "feed" }];
};
const card = async (input: PlatformSurfaceContext) => {
  calls.push(input);
  return { title: "card" };
};
mock.module("./private/plugins/dvhs-csf/services/plugin-platform", () => ({
  resolveCsfPlatformFeedItems: feed,
  resolveCsfPlatformDashboardCard: card,
}));
const {
  getPlatformPlugin,
  platformPluginKeys,
  hasProjectHook,
  hasProjectSteps,
  platformContractDefinitions,
} = await import("./platform-registry");
const { listRegisteredPlugins } = await import("./registry");

test("every platform plugin has the exact registered manifest, methods and no workspace renderer", () => {
  const plugins = listRegisteredPlugins();
  expect(platformPluginKeys()).toEqual(
    plugins.map((p) => p.manifest.key).sort(),
  );
  expect(getPlatformPlugin("missing")).toBeUndefined();
  for (const plugin of plugins) {
    const projected = getPlatformPlugin(plugin.manifest.key);
    expect(projected?.manifest).toBe(plugin.manifest);
    expect(projected?.lifecycle ?? {}).not.toHaveProperty("onInstall");
    expect(projected?.lifecycle ?? {}).not.toHaveProperty("onDataDelete");
    expect(typeof projected?.resolvePlatformDashboardCard).toBe(
      typeof plugin.resolvePlatformDashboardCard,
    );
    expect(typeof projected?.resolvePlatformFeedItems).toBe(
      typeof plugin.resolvePlatformFeedItems,
    );
    expect(projected).not.toHaveProperty("renderOrganizationPage");
    expect(projected).not.toHaveProperty("renderSurface");
    for (const hook of [
      "onSignup",
      "onProjectClone",
      "onProjectCreate",
    ] as const) {
      expect(projected?.lifecycle?.[hook]).toBe(plugin.lifecycle?.[hook]);
      expect(hasProjectHook(hook)).toBe(
        plugins.some((p) => typeof p.lifecycle?.[hook] === "function"),
      );
    }
  }
});
test("admin contract metadata matches the full registry without exposing privileged handlers", async () => {
  const { buildPluginRuntimeContractRow } = await import("./runtime-contracts");
  const now = new Date(0);
  for (const plugin of listRegisteredPlugins()) {
    const projected = platformContractDefinitions().find(
      (item) => item.manifest.key === plugin.manifest.key,
    )!;
    expect(buildPluginRuntimeContractRow(projected, now)).toEqual(
      buildPluginRuntimeContractRow(plugin, now),
    );
  }
});
// The pinned dispatcher below covers unsampled configurations and roles.
test("the editor only skips project steps when the registered plugins contribute none", async () => {
  const hook = "project.create.additional_steps";
  expect(hasProjectSteps()).toBe(false);
  for (const plugin of listRegisteredPlugins()) {
    expect(plugin.manifest.behaviorAccess?.[hook]).toBeUndefined();
    for (const viewerRole of ["admin", "staff"] as const) {
      const steps = await plugin.resolveBehaviorHook?.(hook, {
        organizationId: "fixture",
        pluginConfiguration: null,
        viewerRole,
      });
      expect(steps ?? []).toEqual([]);
    }
  }
});

test("the full and lightweight registries forward the same scoped viewer and limit to both private resolvers", async () => {
  const plugin = listRegisteredPlugins().find(
    (plugin) => plugin.manifest.key === "dvhs-csf",
  )!;
  const data = getPlatformPlugin(plugin.manifest.key)!;
  const context: PlatformSurfaceContext = {
    userId: "test-member",
    organizationId: "fixture",
    organizationName: "Test",
    organizationSlug: null,
    viewerRole: "member",
    pluginConfiguration: null,
    limit: 2,
  };
  expect(await data.resolvePlatformFeedItems!(context)).toEqual(
    await plugin.resolvePlatformFeedItems!(context),
  );
  expect(await data.resolvePlatformDashboardCard!(context)).toEqual(
    await plugin.resolvePlatformDashboardCard!(context),
  );
  expect(calls).toEqual([context, context, context, context]);
});

// The pinned private entry points currently forward the complete context
// without branching. A sampled parity check cannot prove that a newly added
// guard also applies to the lightweight loader. Fail the required unit gate
// on *any* entry-point change, even a guard outside the synthetic cases.
// Before either entry point changes behavior, share a data-only export in
// the private repository and integrate that entry here.
test("the server projection cannot outlive the reviewed private entry points", () => {
  const entries = {
    "registry.ts":
      "47b93d7b2ff6ca8a55ea4a752eaadff4122d8bf2c22e634144e1118802c6ea73",
    "plugins/dvhs-csf/plugin.tsx":
      "585c43d21f434d369c7b30244ba93c9e6b93463fe33c92b0f2603ecb5fe3ae91",
    // Project creation has no contribution, including under conditional
    // targeting. Review a changed dispatcher before skipping its queries.
    "plugins/dvhs-csf/plugin-behavior.tsx":
      "f577b2619455b185787aa27b06530ceca6e88e4a30396388f88d59ec04884ba4",
  };
  for (const [file, digest] of Object.entries(entries)) {
    const source = readFileSync(new URL("./private/" + file, import.meta.url));
    expect(
      createHash("sha256").update(source).digest("hex"),
      "Review the private data-only contract before changing " + file,
    ).toBe(digest);
  }
});
