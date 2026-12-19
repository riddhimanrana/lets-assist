import { beforeEach, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
mock.module("server-only", () => ({}));

type QueryResult = { data: unknown; error: unknown };

const FAILURE = {
  code: "08006",
  message: "fictional connection failure at db.internal.test",
};
const createdRows = [
  {
    id: "created-1",
    title: "Fictional park cleanup",
    creator_id: "viewer",
    workflow_status: "published",
    event_type: "oneTime",
    schedule: null,
    recurrence_rule: null,
    confirmed: [{ count: 1 }],
    pending: [{ count: 2 }],
  },
];
const volunteeredProject = {
  id: "volunteered-1",
  title: "Fictional food drive",
  creator_id: "organizer",
  workflow_status: "published",
  event_type: "oneTime",
  schedule: null,
  published: null,
};
// Two signups for one project must still produce one card.
const signupRows = [
  {
    id: "signup-1",
    status: "approved",
    schedule_id: "oneTime",
    projects: volunteeredProject,
  },
  {
    id: "signup-2",
    status: "approved",
    schedule_id: "oneTime",
    projects: volunteeredProject,
  },
];

const state: {
  user: { id: string } | null;
  created: QueryResult;
  signups: QueryResult;
  reads: string[];
  creatorLookups: string[][];
} = {
  user: { id: "viewer" },
  created: { data: [], error: null },
  signups: { data: [], error: null },
  reads: [],
  creatorLookups: [],
};

function resultFor(table: string): QueryResult {
  if (table === "projects") return state.created;
  if (table === "project_signups") return state.signups;
  throw new Error("Unexpected table " + table);
}

mock.module("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
  useRouter: () => ({ refresh: () => {} }),
}));

mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      state.reads.push(table);
      const query = {
        select: (selection: string) => {
          expect(selection).not.toMatch(
            /signup_form_schema|documents|waiver_|calendar_event|review_notes/,
          );
          if (table === "projects")
            expect(selection).toContain(
              "project_signups!project_signups_project_id_fkey(count)",
            );
          return query;
        },
        eq: (field: string, value: string) => {
          if (field.endsWith("_id")) expect(value).toBe("viewer");
          return query;
        },
        in: () => query,
        order: () => query,
        limit: async () => {
          const result = resultFor(table);
          return {
            ...result,
            count: Array.isArray(result.data) ? result.data.length : null,
          };
        },
      };
      return query;
    },
  }),
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: state.user }),
}));
mock.module("@/lib/profile/public", () => ({
  getPublicProfilesByIds: async (ids: string[]) => {
    state.creatorLookups.push(ids);
    return {
      data: [
        {
          id: "organizer",
          full_name: "Fictional Organizer",
          avatar_url: null,
          username: "fictional-organizer",
        },
      ],
      error: null,
    };
  },
}));

const { default: UserProjects } = await import("./UserProjects");
async function view(tab: "volunteering" | "created") {
  const html = renderToStaticMarkup(await UserProjects({ tab }));
  expect(html).not.toContain(FAILURE.message);
  return html;
}

describe("my projects read errors", () => {
  beforeEach(() => {
    state.user = { id: "viewer" };
    state.created = { data: createdRows, error: null };
    state.signups = { data: signupRows, error: null };
    state.reads = [];
    state.creatorLookups = [];
  });

  test("both tabs show counts, one card per project, and the right host", async () => {
    const html = await view("volunteering");
    expect(html).toMatch(/Volunteering for.*?>1<\/span>/);
    expect(html).toMatch(/Created.*?>1<\/span>/);
    expect(html).not.toContain("count unavailable");
    expect(html.match(/href="\/projects\/volunteered-1"/g)).toHaveLength(1);
    expect(html).toContain("Fictional Organizer");
    expect(html).toContain("Upcoming");
    expect(state.reads).toEqual(["projects", "project_signups"]);
    expect(state.creatorLookups).toEqual([["organizer"]]);
    const created = await view("created");
    expect(created).toContain("1 confirmed signup · 2 pending");
    expect(created).toContain('href="/projects/created-1/signups"');
    expect(created).toContain('href="/projects/created-1/attendance"');
    expect(created).toContain('href="/projects/created-1/hours"');
  });
  test("a failed created read is unknown while volunteering still loads", async () => {
    state.created = { data: null, error: FAILURE };
    const failed = await view("created");
    expect(failed).toContain("Created, count unavailable");
    expect(failed).toContain("load the projects you created");
    expect(failed).not.toContain("No projects created yet");
    expect(await view("volunteering")).toContain("Fictional food drive");
  });
  test("a failed volunteering read is unknown while created still loads", async () => {
    state.signups = { data: null, error: FAILURE };
    const failed = await view("volunteering");
    expect(failed).toContain("Volunteering for, count unavailable");
    expect(failed).toContain("load your volunteer signups");
    expect(failed).not.toContain("No volunteer signups yet");
    expect(await view("created")).toContain("Fictional park cleanup");
    expect(state.creatorLookups).toEqual([]);
  });
  test("both reads failing shows two unknown counts and no backend detail", async () => {
    state.created = { data: null, error: FAILURE };
    state.signups = { data: null, error: FAILURE };
    for (const tab of ["created", "volunteering"] as const) {
      const html = await view(tab);
      expect(html.match(/count unavailable/g)).toHaveLength(2);
      expect(html).toContain("Try again");
      expect(html).not.toContain(FAILURE.code);
    }
  });
  test("successful empty reads keep zero counts and normal empty states", async () => {
    state.created = { data: [], error: null };
    state.signups = { data: [], error: null };
    const html = await view("volunteering");
    expect(html).toContain("No volunteer signups yet");
    expect(html).not.toContain("count unavailable");
    expect(html).toMatch(/Volunteering for.*?>0<\/span>/);
    expect(html).toMatch(/Created.*?>0<\/span>/);
    expect(await view("created")).toContain("No projects created yet");
    expect(state.creatorLookups).toEqual([]);
  });

  test("a signed-out visitor is still redirected before any read", async () => {
    state.user = null;

    await expect(UserProjects()).rejects.toThrow("redirect:/login");
    expect(state.reads).toEqual([]);
  });
});
