import { beforeEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

const organization = {
  id: "org-1",
  username: "example-club",
  name: "Example Club",
  type: "school",
  created_at: "2025-05-13T00:00:00Z",
};
const failure = { message: "Private lookup details", status: 503 };
type Read = { data: unknown; error: typeof failure | null };
let profile: Read;
let membership: Read;
let authError: typeof failure | null;
let signedIn: boolean;
const reads: string[] = [];

mock.module("next/navigation", () => ({
  notFound: () => {
    throw new Error("not-found");
  },
  redirect: (path: string) => {
    throw new Error("redirect:" + path);
  },
  useRouter: () => ({
    refresh: () => {
      throw new Error("Unexpected automatic refresh");
    },
  }),
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({
    user: signedIn && !authError ? { id: "viewer" } : null,
    error: authError,
  }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      reads.push(table);
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => {
          if (table === "organization_public_read_model") return profile;
          if (table === "organization_members") return membership;
          throw new Error("Unexpected lookup");
        },
      };
      return query;
    },
  }),
}));
mock.module("@/lib/supabase/preview-source.server", () => ({
  getServerPreviewSource: async () => "local",
}));
mock.module("@/lib/plugins/registry", () => ({ getRegisteredPlugin: mock() }));
mock.module("@/lib/plugins/resolve-org-plugins", () => ({
  resolveOrganizationPluginExperiences: async () => [],
  hasOrganizationPluginAccess: mock(),
}));
mock.module("@/lib/plugins/resolve-plugin-surfaces", () => ({
  resolveOrganizationPluginSurfaces: async () => [],
}));
const navigation = mock(async () => ({ tabs: [], overrides: [], plugins: [] }));
mock.module("./server/plugin-navigation-read", () => ({
  loadOrganizationPluginNavigation: navigation,
}));
mock.module("./reports/actions", () => ({
  getOrganizationReportData: async () => ({
    data: { metrics: { totalHours: 0 } },
  }),
}));
mock.module("@/lib/organization/report-service", () => ({
  getPublicOrganizationReportSummary: async () => ({ totalHours: 0 }),
}));
mock.module("./server/organization-project-read", () => ({
  readOrganizationProjects: async () => ({ data: [], error: null }),
}));
mock.module("./member-roster-profiles", () => ({
  readVisibleRoster: async () => [],
}));
mock.module("./server/setup-checklist-query", () => ({
  loadOrganizationSetupChecklist: async () => null,
}));
mock.module("@/components/organization/OrganizationHeader", () => ({
  default: ({ userRole }: { userRole: string | null }) => (
    <div>{userRole ?? "Join this organization"}</div>
  ),
}));
mock.module("@/components/organization/OrganizationTabs", () => ({
  default: () => <div>Workspace</div>,
}));
mock.module("@/components/organization/OrganizationSetupChecklist", () => ({
  default: () => null,
}));
mock.module("./outreach/actions", () => ({
  getMyOutreachPreference: mock(),
  listOutreachProjects: mock(),
}));
mock.module("./outreach/OutreachWorkspace", () => ({
  OutreachWorkspace: () => <div>Outreach Workspace</div>,
}));
mock.module("./email-preferences/EventEmailPreference", () => ({
  EventEmailPreference: mock(),
}));

const { default: profilePage, generateMetadata } = await import("./page");
const { default: outreachPage } = await import("./outreach/page");
const { default: preferencesPage } = await import("./email-preferences/page");
const props = {
  params: Promise.resolve({ id: organization.username }),
  searchParams: Promise.resolve({}),
};

beforeEach(() => {
  profile = { data: organization, error: null };
  membership = { data: null, error: null };
  authError = null;
  signedIn = true;
  reads.length = 0;
  navigation.mockClear();
});

function expectRetry(html: string) {
  expect(html).toContain('role="alert"');
  expect(html).toContain(">Try again</button>");
  expect(html).not.toContain(failure.message);
  expect(html).not.toContain("Join this organization");
  expect(html).not.toContain("Workspace");
  expect(navigation).not.toHaveBeenCalled();
}

for (const [label, page] of [
  ["profile", profilePage],
  ["outreach", outreachPage],
  ["email preferences", preferencesPage],
] as const) {
  test(
    label + " offers a retry on a lookup failure and preserves a real 404",
    async () => {
      profile = { data: null, error: failure };
      expectRetry(renderToStaticMarkup(await page(props)));
      expect(reads).toEqual(["organization_public_read_model"]);
      profile = { data: null, error: null };
      await expect(page(props)).rejects.toThrow("not-found");
    },
  );

  test(
    label + " preserves the current URL on temporary authentication failures",
    async () => {
      authError = failure;
      expectRetry(renderToStaticMarkup(await page(props)));
      expect(reads).not.toContain("organization_members");
    },
  );
}

test("metadata only reports not found after a successful lookup", async () => {
  profile = { data: null, error: failure };
  expect((await generateMetadata(props)).title).toBe(
    "Organization unavailable",
  );
  profile = { data: null, error: null };
  expect((await generateMetadata(props)).title).toBe("Organization Not Found");
});

test("a membership failure keeps the admin out of visitor mode until a retry succeeds", async () => {
  membership = { data: null, error: failure };
  expectRetry(renderToStaticMarkup(await profilePage(props)));
  expect(reads).toEqual([
    "organization_public_read_model",
    "organization_members",
  ]);
  membership = {
    data: { user_id: "viewer", role: "admin", status: "active" },
    error: null,
  };
  const html = renderToStaticMarkup(await profilePage(props));
  expect(html).toContain(">admin<");
  expect(html).toContain("Workspace");
  expect(html).not.toContain("Join this organization");
  expect(navigation).toHaveBeenCalledTimes(1);
});

test("a genuine nonmember or signed-out visitor still sees the public profile", async () => {
  for (const authenticated of [true, false]) {
    signedIn = authenticated;
    reads.length = 0;
    expect(renderToStaticMarkup(await profilePage(props))).toContain(
      "Join this organization",
    );
    expect(reads.includes("organization_members")).toBe(signedIn);
  }
});

test("signed-out visitors still need to log in before opening email tools", async () => {
  signedIn = false;
  await expect(outreachPage(props)).rejects.toThrow(
    "redirect:/login?redirect=",
  );
  await expect(preferencesPage(props)).rejects.toThrow(
    "redirect:/login?redirect=",
  );
  expect(reads).toEqual([]);
});

test("nonadmins still redirect away from outreach", async () => {
  membership = {
    data: { user_id: "viewer", role: "member", status: "active" },
    error: null,
  };
  await expect(outreachPage(props)).rejects.toThrow(
    "redirect:/organization/example-club",
  );
});

test("outreach keeps an unavailable admin check separate from a denial", async () => {
  membership = { data: null, error: failure };
  expectRetry(renderToStaticMarkup(await outreachPage(props)));
  membership = { data: { role: "admin", status: "active" }, error: null };
  expect(renderToStaticMarkup(await outreachPage(props))).toContain(
    "Outreach Workspace",
  );
});
