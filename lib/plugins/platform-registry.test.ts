import { expect, mock, test } from "bun:test";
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
const { getPlatformPlugin, platformPluginKeys, hasProjectHook } =
  await import("./platform-registry");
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
