import { beforeEach, expect, mock, test } from "bun:test";

const orgId = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const userId = "33333333-3333-4333-8333-333333333333";
let role: string | null = "admin";
let active = true;
let reads = 0;
const filters: Array<[string, unknown]> = [];
const row: {
  id: string;
  title: string;
  organization_id: string;
  workflow_status: string | null;
  waiver_required: boolean;
  waiver_disable_esignature: boolean;
  can_be_managed_by_staff: boolean;
  creator_id: string;
  visibility: string;
  status: string;
} = {
  id: "project",
  title: "Campus cleanup",
  organization_id: orgId,
  workflow_status: "published",
  waiver_required: true,
  waiver_disable_esignature: false,
  can_be_managed_by_staff: false,
  creator_id: "other",
  visibility: "public",
  status: "upcoming",
};
let rows = [row];
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: { id: userId } }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from(table: string) {
      if (table === "organization_members") {
        const predicates: Record<string, unknown> = {};
        const query = {
          select: () => query,
          eq: (field: string, value: unknown) => {
            predicates[field] = value;
            return query;
          },
          maybeSingle: async () => ({
            data:
              active &&
              predicates.organization_id === orgId &&
              predicates.user_id === userId &&
              predicates.status === "active"
                ? { role, status: "active" }
                : null,
            error: null,
          }),
        };
        return query;
      }
      expect(table).toBe("projects");
      reads++;
      let matches = rows;
      const query = {
        select: () => query,
        eq: (key: keyof typeof row, value: unknown) => {
          matches = matches.filter((r) => r[key] === value);
          return query;
        },
        ilike: (key: string, value: string) => {
          filters.push([key, value]);
          return query;
        },
        or: (expression: string) => {
          expect(expression).toBe(
            "workflow_status.is.null,workflow_status.eq.published",
          );
          matches = matches.filter(
            (r) =>
              r.workflow_status === null || r.workflow_status === "published",
          );
          return query;
        },
        order: () => query,
        range: async (start: number, end: number) => ({
          data: matches.slice(start, end + 1),
          error: null,
        }),
      };
      return query;
    },
  }),
}));
const { getWorkspaceProjects } = await import("./workspace-projects");
beforeEach(() => {
  role = "admin";
  active = true;
  reads = 0;
  rows = [row];
  filters.length = 0;
});
test("only active staff or administrators read a project workspace", async () => {
  for (const [membershipRole, isActive] of [
    ["member", true],
    ["staff", false],
    ["admin", false],
    [null, true],
  ] as const) {
    role = membershipRole;
    active = isActive;
    expect(
      await getWorkspaceProjects({ organizationId: orgId }),
    ).toHaveProperty("error");
  }
  expect(reads).toBe(0);
});
test("organization, publication and waiver filters are enforced", async () => {
  rows = [
    row,
    { ...row, id: "draft", workflow_status: "draft" },
    { ...row, organization_id: otherId },
    { ...row, id: "optional", waiver_required: false },
  ];
  const result = await getWorkspaceProjects({
    organizationId: orgId,
    requiredOnly: true,
  });
  expect(result).toMatchObject({
    more: false,
    projects: [{ id: "project", canManage: true, waiverRequired: true }],
  });
  expect(
    await getWorkspaceProjects({ organizationId: otherId }),
  ).toHaveProperty("error");
});
test("published projects with a null workflow status stay in the workspace list", async () => {
  rows = [
    row,
    { ...row, id: "legacy", workflow_status: null },
    { ...row, id: "draft", workflow_status: "draft" },
  ];
  const result = await getWorkspaceProjects({ organizationId: orgId });
  if ("error" in result) throw Error(result.error);
  expect(result.projects.map((project) => project.id)).toEqual([
    "project",
    "legacy",
  ]);
});
test("staff waiver actions follow project management permissions and the next-page row is withheld", async () => {
  role = "staff";
  rows = Array.from({ length: 21 }, (_, i) => ({
    ...row,
    id: String(i),
    can_be_managed_by_staff: i === 1,
    creator_id: i === 2 ? userId : "other",
  }));
  const result = await getWorkspaceProjects({ organizationId: orgId });
  if ("error" in result) throw Error(result.error);
  expect(result.projects).toHaveLength(20);
  expect(result.more).toBe(true);
  expect(result.projects.slice(0, 3).map((p) => p.canManage)).toEqual([
    false,
    true,
    true,
  ]);
  expect(
    await getWorkspaceProjects({ organizationId: orgId, page: 1 }),
  ).toMatchObject({ more: false, projects: [{ id: "20" }] });
});
test("title wildcard characters are literal and malformed pagination is rejected", async () => {
  await getWorkspaceProjects({ organizationId: orgId, search: "100%_clean" });
  expect(filters).toEqual([["title", "%100\\%\\_clean%"]]);
  expect(
    await getWorkspaceProjects({ organizationId: orgId, page: -1 }),
  ).toHaveProperty("error");
  expect(reads).toBe(1);
});

test("the waiver register distinguishes print-only projects from projects accepting e-signatures", async () => {
  rows = [
    row,
    { ...row, id: "paper", waiver_disable_esignature: true },
    {
      ...row,
      id: "optional",
      waiver_required: false,
      waiver_disable_esignature: true,
    },
  ];
  const result = await getWorkspaceProjects({ organizationId: orgId });
  if ("error" in result) throw Error(result.error);
  expect(
    result.projects.map((project) => project.requiresPaperSignature),
  ).toEqual([false, true, false]);
});
