import { beforeEach, expect, mock, test } from "bun:test";
import { PUBLISHED_WORKFLOW_FILTER } from "@/lib/projects/published-workflow-filter";

const project = {
  organization_id: "club",
  status: "completed",
  workflow_status: "published" as string | null,
  visibility: "public",
  cancelled_at: null as string | null,
};
const award = {
  id: "a",
  projects: project,
  type: "verified" as string | null,
  credited_minutes: 65 as number | null,
  event_start: "2026-09-20T03:00:00Z",
  event_end: "2026-09-20T05:00:00Z",
};
let rows: (typeof award)[] = [];
let count: number | null = null;
let fail = false;
let pages = 0;
const columns: string[] = [];
const filters: unknown[][] = [];
const client = {
  from(table: string) {
    if (table !== "certificates") throw Error("Unexpected query");
    let cursor = "";
    let limit = 10;
    const query = {
      select(projection: string) {
        columns.push(projection);
        return query;
      },
      eq(...args: unknown[]) {
        filters.push(["eq", ...args]);
        return query;
      },
      neq(...args: unknown[]) {
        filters.push(["neq", ...args]);
        return query;
      },
      is(...args: unknown[]) {
        filters.push(["is", ...args]);
        return query;
      },
      or(...args: unknown[]) {
        filters.push(["or", ...args]);
        return query;
      },
      gte(...args: unknown[]) {
        filters.push(["gte", ...args]);
        return query;
      },
      lte(...args: unknown[]) {
        filters.push(["lte", ...args]);
        return query;
      },
      order() {
        return query;
      },
      limit(n: number) {
        limit = n;
        return query;
      },
      gt(_column: string, after: string) {
        cursor = after;
        return query;
      },
      then(resolve: (result: unknown) => void) {
        pages++;
        const data = rows.filter((row) => row.id > cursor).slice(0, limit);
        resolve({
          data,
          count: count ?? rows.length,
          error: fail ? { message: "Unavailable" } : null,
        });
      },
    };
    return query;
  },
};
mock.module("@/lib/supabase/admin", () => ({ getAdminClient: () => client }));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: () => {
    throw Error("No account needed");
  },
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: () => {
    throw Error("No private report needed");
  },
}));
const { getPublicOrganizationReportSummary: summary } =
  await import("./report-service");
beforeEach(() => {
  rows = [award];
  count = null;
  fail = false;
  pages = 0;
  columns.length = 0;
  filters.length = 0;
});

test("public totals use only public awards, bounded by issuance and end, and never select contacts", async () => {
  rows.push({
    ...award,
    id: "b",
    type: null,
    projects: { ...project, workflow_status: null },
    credited_minutes: null,
  });
  expect(await summary("club")).toEqual({ totalHours: 3.1 });
  expect(columns).toHaveLength(1);
  expect(columns[0]).toContain("projects!certificates_project_id_fkey!inner");
  expect(columns[0]).not.toMatch(/email|name|volunteer|signup|profile|user_id/);
  expect(filters).toContainEqual(["eq", "projects.organization_id", "club"]);
  expect(filters).toContainEqual(["eq", "projects.visibility", "public"]);
  expect(filters).toContainEqual(["is", "projects.cancelled_at", null]);
  expect(filters).toContainEqual(["neq", "projects.status", "cancelled"]);
  expect(filters).toContainEqual([
    "or",
    PUBLISHED_WORKFLOW_FILTER,
    { referencedTable: "projects" },
  ]);
  expect(filters).toContainEqual([
    "or",
    "type.eq.verified,type.eq.platform,type.is.null",
  ]);
  expect(filters).toContainEqual(["gte", "issued_at", expect.any(String)]);
  expect(filters).toContainEqual(["lte", "issued_at", expect.any(String)]);
  expect(filters).toContainEqual(["lte", "event_end", expect.any(String)]);
});

test("untrusted or changed projections never count toward public hours", async () => {
  for (const delta of [
    { visibility: "unlisted" },
    { visibility: "organization_only" },
    { workflow_status: "draft" },
    { organization_id: "other" },
    { status: "cancelled" },
    { cancelled_at: "2026-01-01" },
  ]) {
    rows = [{ ...award, projects: { ...project, ...delta } }];
    expect(await summary("club")).toBeNull();
  }
  for (const type of ["self-reported", "imported", ""]) {
    rows = [{ ...award, type }];
    expect(await summary("club")).toBeNull();
  }
});

test("all pages contribute canonical minutes, with one final rounding and no partial totals", async () => {
  rows = Array.from({ length: 1005 }, (_, i) => ({
    ...award,
    id: String(i).padStart(5, "0"),
    credited_minutes: 1,
  }));
  expect(await summary("club")).toEqual({ totalHours: 16.8 });
  expect(pages).toBe(3);
  count = 1006;
  expect(await summary("club")).toBeNull();
  count = 100001;
  expect(await summary("club")).toBeNull();
  fail = true;
  expect(await summary("club")).toBeNull();
  fail = false;
  count = 0;
  rows = [];
  expect(await summary("club")).toEqual({ totalHours: 0 });
});
