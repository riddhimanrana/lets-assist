import { beforeEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("server-only", () => ({}));
// React installs a request cache only in a server render. Supply that seam
// here so real consumers can start in parallel, just as under Suspense.
let renderCache = new Map<string, unknown>();
const react = await import("react");
mock.module("react", () => ({
  ...react,
  cache: (fn: (...args: unknown[]) => unknown) => {
    const id = crypto.randomUUID();
    return (...args: unknown[]) => {
      const key = JSON.stringify([id, ...args]);
      if (!renderCache.has(key)) renderCache.set(key, fn(...args));
      return renderCache.get(key);
    };
  },
}));
let source = "local";
let expectLogoProjection = true;
let queryError = false;
let isMember = true;
let useSlug = true;
let hasLogo = true;
let showPluginContent = true;
let hiddenPluginKeys: string[] = [];
let accessibleOrganizationIds = ["local-org"];
let accessiblePluginKey = "dvhs-csf";
let extraOrganization = false;
let wantsStaffFeed = false;
let wantsStaffLinks = false;
const feedResolver = mock(async () => []);
const calls: Array<{ source: string; field: string; value: string }> = [];

function client(label: string) {
  return {
    from(table: string) {
      expect(table).toBe("organization_members");
      return {
        select(columns: string, options: unknown) {
          expect(options).toEqual({ count: "exact" });
          expect(columns).toBe(
            expectLogoProjection
              ? "id,organization_id,role,organization:organizations(id,name,username,logo_url)"
              : "id,organization_id,role,organization:organizations(id,name,username)",
          );
          const query = {
            eq(field: string, value: string) {
              calls.push({ source: label, field, value });
              return query;
            },
            order(column: string, options: unknown) {
              expect(column).toBe("id");
              expect(options).toEqual({ ascending: true });
              return query;
            },
            limit(n: number) {
              expect(n).toBeGreaterThanOrEqual(2);
              return query;
            },
            then(resolve: (value: unknown) => unknown) {
              return Promise.resolve({
                count: isMember ? (extraOrganization ? 2 : 1) : 0,
                error: queryError ? { message: "Unavailable" } : null,
                data: isMember
                  ? [
                      {
                        id: "membership-1",
                        organization_id: `${label}-org`,
                        role: "member",
                        organization: {
                          id: `${label}-org`,
                          name: `${label} chapter`,
                          username: useSlug ? `${label}-chapter` : null,
                          logo_url: hasLogo
                            ? "https://example.com/chapter-logo.png"
                            : null,
                        },
                      },
                      ...(extraOrganization
                        ? [
                            {
                              id: "membership-2",
                              organization_id: "other-org",
                              role: "member",
                              organization: {
                                id: "other-org",
                                name: "Other group",
                                username: "other-group",
                                logo_url: null,
                              },
                            },
                          ]
                        : []),
                    ]
                  : [],
              }).then(resolve);
            },
          };
          return query;
        },
      };
    },
  };
}

const createClient = mock(async () => client("local"));
const loadPluginDisplayPreferences = mock(async () => ({
  showPluginContent,
  hiddenPluginKeys,
}));
const accessibleInstalls = mock(async (organizationIds: string[]) =>
  organizationIds
    .filter((organizationId) =>
      accessibleOrganizationIds.includes(organizationId),
    )
    .map((organizationId) => ({
      organization_id: organizationId,
      plugin_key: accessiblePluginKey,
      installed_version: "1.1.0",
      force_update_version: null,
    })),
);
mock.module("@/lib/supabase/server", () => ({ createClient }));
mock.module("@/lib/plugins/plugin-display-preferences", () => ({
  loadPluginDisplayPreferences,
  isPluginHidden: (
    preferences: { hiddenPluginKeys: string[] },
    pluginKey: string,
  ) => preferences.hiddenPluginKeys.includes(pluginKey),
}));
mock.module("@/lib/supabase/admin", () => ({ getAdminClient: () => ({}) }));
mock.module("@/lib/plugins/organization-plugin-access", () => ({
  loadAccessibleOrganizationPluginAccess: ({
    organizationIds,
  }: {
    organizationIds: string[];
  }) => accessibleInstalls(organizationIds),
}));
mock.module("@/lib/plugins/platform-registry", () => ({
  platformPluginKeys: () => ["dvhs-csf"],
  getPlatformPlugin: (key: string) =>
    key === "dvhs-csf"
      ? {
          manifest: {
            key,
            organizationExperience: {},
            minimumRole: wantsStaffLinks ? "staff" : "member",
            platformSurfaces: {
              "platform.home.feed": wantsStaffFeed ? "staff" : "member",
            },
          },
          resolvePlatformFeedItems: feedResolver,
        }
      : undefined,
}));
mock.module("@/lib/supabase/preview-source.server", () => ({
  getServerPreviewSource: async () => source,
}));
mock.module("@/lib/supabase/preview-source", () => ({
  createRemoteReadonlyClient: () => {
    throw new Error("Anonymous preview must not query private memberships");
  },
  getRemoteUserIdForLocalUser: () => {
    throw new Error("A local email map does not authorize remote membership");
  },
}));

const { HomeOrganizationLinks } = await import("./HomeOrganizationLinks");

beforeEach(() => {
  renderCache.clear();
  wantsStaffFeed = false;
  wantsStaffLinks = false;
  feedResolver.mockClear();
  expectLogoProjection = true;
  source = "local";
  queryError = false;
  isMember = true;
  useSlug = true;
  hasLogo = true;
  showPluginContent = true;
  hiddenPluginKeys = [];
  accessibleOrganizationIds = ["local-org"];
  accessiblePluginKey = "dvhs-csf";
  extraOrganization = false;
  calls.length = 0;
  createClient.mockClear();
  loadPluginDisplayPreferences.mockClear();
  accessibleInstalls.mockClear();
});

async function renderLinks() {
  return renderToStaticMarkup(
    await HomeOrganizationLinks({
      userId: "local-member",
    }),
  );
}

test("local mode uses the signed-in local account and active memberships", async () => {
  expect(await renderLinks()).toContain('href="/organization/local-chapter"');
  expect(createClient).toHaveBeenCalledTimes(1);
  expect(calls).toEqual([
    { source: "local", field: "user_id", value: "local-member" },
    { source: "local", field: "status", value: "active" },
  ]);
});

test("anonymous remote preview offers the directory without reading memberships", async () => {
  source = "remote";
  const html = await renderLinks();
  expect(html).toContain('href="/organization"');
  expect(html).toContain("Open organizations");
  expect(html).not.toContain("local-chapter");
  expect(html).not.toContain("Your organizations");
  expect(createClient).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
});

test("a membership read error renders no organization links", async () => {
  queryError = true;
  expect(await renderLinks()).toBe("");
});

test("organization card shows its name and logo with one direct navigation link", async () => {
  const html = await renderLinks();
  expect(html).toContain('src="https://example.com/chapter-logo.png"');
  expect(html).toContain(
    '<h2 class="text-base font-semibold">local chapter</h2>',
  );
  expect(html.match(/href="\/organization\/local-chapter"/g)).toHaveLength(1);
  expect(html).toContain("Open local chapter");
});

test("accounts without active organization memberships receive no card", async () => {
  isMember = false;
  expect(await renderLinks()).toBe("");
});

test("only organizations with accessible DVHS CSF installs receive a shortcut", async () => {
  extraOrganization = true;
  const html = await renderLinks();
  expect(html).toContain("local chapter");
  expect(html).not.toContain("Other group");
  expect(accessibleInstalls).toHaveBeenCalledWith(["local-org", "other-org"]);
});

test("accounts without an accessible DVHS CSF install receive no shortcut", async () => {
  accessibleOrganizationIds = [];
  expect(await renderLinks()).toBe("");
});

test("access to another plugin does not create an organization shortcut", async () => {
  accessiblePluginKey = "other-plugin";
  expect(await renderLinks()).toBe("");
});

test("the global plugin content setting hides the CSF shortcut", async () => {
  showPluginContent = false;
  expect(await renderLinks()).toBe("");
  expect(accessibleInstalls).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
});

test("the DVHS CSF content setting hides the CSF shortcut", async () => {
  hiddenPluginKeys = ["dvhs-csf"];
  expect(await renderLinks()).toBe("");
  expect(accessibleInstalls).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
});

test("organization without a logo or slug retains accessible direct navigation", async () => {
  useSlug = false;
  hasLogo = false;
  const html = await renderLinks();
  expect(html).toContain('href="/organization/local-org"');
  expect(html).toContain("Open local chapter");
  expect(html).not.toContain("chapter-logo.png");
});

const { resolvePlatformFeedItems, resolvePlatformDashboardCards } =
  await import("@/lib/plugins/resolve-platform-surfaces");
test("feed and shortcuts share access reads within one render and never between viewers or surfaces", async () => {
  const [links] = await Promise.all([
    renderLinks(),
    resolvePlatformFeedItems("local-member"),
  ]);
  expect(links).toContain("local chapter");
  expect(loadPluginDisplayPreferences).toHaveBeenCalledTimes(1);
  expect(accessibleInstalls).toHaveBeenCalledTimes(1);
  isMember = false;
  await resolvePlatformFeedItems("another-member");
  expectLogoProjection = false;
  await resolvePlatformDashboardCards("local-member");
  expectLogoProjection = true;
  expect(loadPluginDisplayPreferences).toHaveBeenCalledTimes(3);
  expect(
    calls.filter((c) => c.field === "user_id").map((c) => c.value),
  ).toEqual(["local-member", "another-member", "local-member"]);
  renderCache = new Map();
  expect(await renderLinks()).toBe("");
  expect(loadPluginDisplayPreferences).toHaveBeenCalledTimes(4);
  expect(accessibleInstalls).toHaveBeenCalledTimes(1);
});

test("organization navigation and the feed independently enforce their own roles", async () => {
  wantsStaffFeed = true;
  expect(await renderLinks()).toContain("local chapter");
  await resolvePlatformFeedItems("local-member");
  expect(feedResolver).not.toHaveBeenCalled();
  expect(accessibleInstalls).toHaveBeenCalledTimes(1);
  renderCache.clear();
  wantsStaffFeed = false;
  wantsStaffLinks = true;
  expect(await renderLinks()).toBe("");
  await resolvePlatformFeedItems("local-member");
  expect(feedResolver).toHaveBeenCalledTimes(1);
});
