import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { ReactElement } from "react";

const drafts = [
  {
    id: "draft-a",
    user_id: "viewer",
    draft_data: {
      basicInfo: { title: "Older event", organizationId: "org-a" },
    },
  },
  {
    id: "draft-b",
    user_id: "viewer",
    draft_data: {
      basicInfo: { title: "Latest event", organizationId: "org-b" },
    },
  },
  {
    id: "other-user-draft",
    user_id: "someone-else",
    draft_data: {
      basicInfo: { title: "Private event", organizationId: "org-b" },
    },
  },
];
const pluginOrganizations: string[] = [];
let includesSteps = true;
const projections: Array<[string, string]> = [];
let draftError = false;
let trusted = true;

class Query {
  filters: Record<string, unknown> = {};
  constructor(private table: string) {}
  select(projection: string) {
    projections.push([this.table, projection]);
    return this;
  }
  eq(field: string, value: unknown) {
    this.filters[field] = value;
    return this;
  }
  or() {
    return this;
  }
  in() {
    return this;
  }
  rows() {
    if (this.table === "project_drafts") {
      return drafts.filter((draft) =>
        Object.entries(this.filters).every(
          ([field, value]) => draft[field as keyof typeof draft] === value,
        ),
      );
    }
    if (this.table === "organization_members") {
      return ["org-a", "org-b", "org-c"]
        .filter(
          (id) =>
            !this.filters.organization_id ||
            id === this.filters.organization_id,
        )
        .map((id) => ({
          organization_id: id,
          role: "admin",
          organizations: { name: id },
        }));
    }
    return [];
  }
  order() {
    return this;
  }
  limit(size: number) {
    return Promise.resolve({
      count: this.rows().length,
      data: this.rows().toReversed().slice(0, size),
      error: draftError ? { message: "unavailable" } : null,
    });
  }
  single() {
    return Promise.resolve({ data: this.rows()[0] ?? null });
  }
  maybeSingle() {
    return this.single();
  }
  then(resolve: (value: unknown) => unknown) {
    return Promise.resolve({ data: this.rows() }).then(resolve);
  }
}

mock.module("next/headers", () => ({
  headers: async () => new Headers({ host: "localhost" }),
}));
mock.module("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
mock.module("./ProjectCreator", () => ({ default: () => null }));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "viewer" } } }) },
    rpc: async (name: string, args: unknown) => {
      expect(name).toBe("is_trusted_member");
      expect(args).toEqual({ p_user: "viewer" });
      return { data: trusted, error: null };
    },
    from: (table: string) => new Query(table),
  }),
}));
mock.module("@/lib/profile/public", () => ({
  getProjectCreatorProfileById: async () => ({
    data: { trusted_member: true },
  }),
}));
mock.module("@/lib/plugins/platform-registry", () => ({
  getPlatformPlugin: () => undefined,
  hasProjectSteps: () => includesSteps,
}));
mock.module("@/lib/plugins/resolve-plugin-behaviors", () => ({
  resolveOrganizationPluginBehaviorHook: async ({
    organizationId,
  }: {
    organizationId: string;
  }) => {
    pluginOrganizations.push(organizationId);
    return [];
  },
}));

const { default: CreateProjectPage } = await import("./page");

async function editor(search: {
  org?: string;
  draft?: string;
  creation?: string;
}) {
  const page = await CreateProjectPage({
    searchParams: Promise.resolve(search),
  });
  return (
    page as ReactElement<{
      children: ReactElement<
        Record<string, unknown> & { creationSessionId: string }
      >;
    }>
  ).props.children;
}

describe("project create route draft intent", () => {
  beforeEach(() => {
    pluginOrganizations.length = 0;
    includesSteps = true;
    projections.length = 0;
    draftError = false;
    trusted = true;
  });

  test("an organization needs no install lookup without registered creation steps", async () => {
    includesSteps = false;
    const result = await editor({ org: "org-c" });
    expect(result.props.initialOrgId).toBe("org-c");
    expect(result.props.pluginSteps).toEqual([]);
    expect(pluginOrganizations).toEqual([]);
  });

  test("new organization project stays empty despite existing drafts", async () => {
    const result = await editor({ org: "org-c" });
    expect(result.props.initialDraftId).toBeNull();
    expect(result.props.initialDraftData).toBeUndefined();
    expect(result.props.initialOrgId).toBe("org-c");
    expect(result.key).toBe(result.props.creationSessionId);
    expect(pluginOrganizations).toEqual(["org-c"]);
  });

  test("each new project reads one membership list and only draft previews, even with the legacy test flag", async () => {
    const old = process.env.E2E_TEST_MODE;
    try {
      process.env.E2E_TEST_MODE = "true";
      trusted = false;
      const result = await editor({ org: "org-c" });
      expect(result.props.canUsePublicVisibility).toBe(false);
      expect(
        projections.filter(([table]) => table === "organization_members"),
      ).toHaveLength(1);
      const previews = projections.filter(
        ([table]) => table === "project_drafts",
      );
      expect(previews).toHaveLength(1);
      expect(previews[0][1]).not.toMatch(
        /\*|(?:^|,)draft_data(?:,|$)|description|waiver/u,
      );
      expect(result.props.drafts).toMatchObject({
        total: 2,
        items: [
          expect.objectContaining({ id: "draft-b" }),
          expect.objectContaining({ id: "draft-a" }),
        ],
      });
    } finally {
      if (old === undefined) delete process.env.E2E_TEST_MODE;
      else process.env.E2E_TEST_MODE = old;
    }
  });
  test("a stale organization link cannot silently start a personal project", async () => {
    const html = renderToStaticMarkup(
      await CreateProjectPage({
        searchParams: Promise.resolve({ org: "inactive" }),
      }),
    );
    expect(html).toContain("Choose another organization");
    expect(html).toContain('href="/organization"');
    expect(html).toContain('href="/projects/create"');
    expect(pluginOrganizations).toEqual([]);
  });

  test("a draft outage does not display an empty list", async () => {
    draftError = true;
    await expect(editor({})).rejects.toThrow(
      "Could not load the project editor",
    );
  });
  test("personal new project does not resume the latest organization draft", async () => {
    const result = await editor({});
    expect(result.props.initialDraftData).toBeUndefined();
    expect(result.props.initialOrgId).toBeUndefined();
    expect(result.key).toBe(result.props.creationSessionId);
  });

  test("a supplied creation identity survives refresh while fresh visits differ", async () => {
    const first = await editor({});
    const refreshed = await editor({ creation: first.props.creationSessionId });
    const unrelated = await editor({});
    expect(refreshed.key).toBe(first.key);
    expect(unrelated.key).not.toBe(first.key);
  });

  test("explicit resume uses the saved organization for both editor and plugins", async () => {
    const result = await editor({ draft: "draft-a", org: "org-c" });
    expect(result.props.initialDraftId).toBe("draft-a");
    expect(result.props.initialOrgId).toBe("org-a");
    expect(result.key).toBe(result.props.creationSessionId);
    expect(pluginOrganizations).toEqual(["org-a"]);
  });

  test("missing and another user's drafts fail instead of selecting a replacement", async () => {
    await expect(editor({ draft: "missing" })).rejects.toThrow("not-found");
    await expect(editor({ draft: "other-user-draft" })).rejects.toThrow(
      "not-found",
    );
  });
});
