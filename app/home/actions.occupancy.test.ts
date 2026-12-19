import { beforeEach, describe, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));
const projectId = "11111111-1111-4111-8111-111111111111";
const organizationId = "22222222-2222-4222-8222-222222222222";
const viewerId = "33333333-3333-4333-8333-333333333333";
const project = {
  id: projectId,
  creator_id: viewerId,
  organization_id: organizationId,
  title: "Fictional cleanup",
  event_type: "oneTime",
  project_timezone: "UTC",
  status: "upcoming",
  created_at: "2026-10-01T00:00:00Z",
  schedule: {
    oneTime: {
      date: "2099-01-01",
      startTime: "09:00",
      endTime: "10:00",
      volunteers: 2000,
    },
  },
};
const calls: { name: string; args: Record<string, unknown> }[] = [];
const order: string[] = [];
let missingCounts = false;
let discoveryFailed = false;
let rawSignupReads = 0;
let role: string | null = null;
let sessionReads = 0;
const visibility: string[][] = [];
let publicFields = "";
let searchFilter = "";
class Query {
  constructor(private table: string) {}
  select(selection: string) {
    if (this.table === "project_discovery_read_model") publicFields = selection;
    return this;
  }
  eq() {
    return this;
  }
  in(field: string, values: string[]) {
    if (field === "visibility") visibility.push(values);
    return this;
  }
  maybeSingle() {
    return Promise.resolve({ data: role ? { role } : null, error: null });
  }
  or(filter: string) {
    if (this.table === "project_discovery_read_model") searchFilter = filter;
    return this;
  }
  range() {
    return this;
  }
  order(column: string) {
    order.push(column);
    return this;
  }
  then(resolve: (value: unknown) => unknown) {
    const data =
      this.table === "project_discovery_read_model" || this.table === "projects"
        ? [project]
        : [];
    return Promise.resolve({
      data: discoveryFailed ? null : data,
      error: discoveryFailed
        ? { message: "Synthetic database unavailable" }
        : null,
    }).then(resolve);
  }
}
const from = (table: string) => {
  if (table === "project_signups") {
    rawSignupReads += 1;
    throw new Error("Raw signup fetch forbidden");
  }
  return new Query(table);
};
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return {
        data: missingCounts
          ? []
          : [
              {
                project_id: projectId,
                slots_filled: 1601,
                slots_filled_by_schedule: { oneTime: 1601 },
              },
            ],
        error: null,
      };
    },
  }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => {
    sessionReads++;
    return {
      from,
      auth: { getUser: async () => ({ data: { user: { id: viewerId } } }) },
    };
  },
}));
mock.module("@/lib/supabase/retry-query", () => ({
  withRetryableSupabaseQuery: async (query: () => unknown) => query(),
}));

const { getActiveProjects } = await import("./actions");
describe("project feed exact occupancy integration", () => {
  beforeEach(() => {
    calls.length = 0;
    order.length = 0;
    missingCounts = false;
    discoveryFailed = false;
    rawSignupReads = 0;
    visibility.length = 0;
    role = null;
    sessionReads = 0;
  });
  test("public discovery requests bounded public aggregates with stable page ordering", async () => {
    const projects = await getActiveProjects();
    expect(projects[0]).toHaveProperty("slots_filled", 1601);
    expect(projects[0]).toHaveProperty("slots_filled_by_schedule", {
      oneTime: 1601,
    });
    expect(calls).toEqual([
      {
        name: "project_occupancy_for_visible_projects",
        args: {
          p_project_ids: [projectId],
          p_viewer_id: null,
          p_organization_id: null,
        },
      },
    ]);
    expect(order).toEqual(["created_at", "id"]);
    expect(rawSignupReads).toBe(0);
  });
  test("organization aggregates bind the session viewer instead of a supplied user ID", async () => {
    const projects = await getActiveProjects(
      21,
      0,
      "upcoming",
      organizationId,
      "forged-viewer",
    );
    expect(projects[0]).toHaveProperty("slots_filled", 1601);
    expect(calls[0].args).toEqual({
      p_project_ids: [projectId],
      p_viewer_id: viewerId,
      p_organization_id: organizationId,
    });
    expect(rawSignupReads).toBe(0);
  });
  test("missing aggregates fail the page instead of claiming empty capacity", async () => {
    missingCounts = true;
    await expect(getActiveProjects()).rejects.toThrow("unavailable");
  });
  test("database failures do not become a successful empty public or organization feed", async () => {
    discoveryFailed = true;
    await expect(getActiveProjects()).rejects.toThrow("unavailable");
    await expect(
      getActiveProjects(21, 0, "upcoming", organizationId),
    ).rejects.toThrow("unavailable");
    expect(calls).toEqual([]);
  });
  test("invalid direct action pagination is refused before querying", async () => {
    await expect(getActiveProjects(1000)).rejects.toThrow(
      "Invalid project search parameters",
    );
    expect(calls).toEqual([]);
  });
});

test("public search uses only the list projection, with location and organization search and no session lookup", async () => {
  sessionReads = 0;
  await getActiveProjects(20, 0, "upcoming", undefined, undefined, {
    searchTerm: "@riverside",
  });
  expect(sessionReads).toBe(0);
  expect(publicFields).toContain("location_data");
  expect(publicFields).not.toMatch(
    /\*|waiver|documents|session_id|calendar|signup_form_schema/,
  );
  expect(searchFilter).toContain('organization_username.ilike."%riverside%"');
  expect(searchFilter).toContain("location.ilike.");
});
test("the alternate group feed also respects active roles and unlisted discovery", async () => {
  visibility.length = 0;
  for (role of [null, "member", "staff"]) {
    await getActiveProjects(20, 0, "upcoming", organizationId);
  }
  expect(visibility).toEqual([
    ["public"],
    ["public", "organization_only"],
    ["public", "organization_only", "unlisted"],
  ]);
});
