import { expect, test } from "bun:test";
import { readOrganizationProjects } from "./organization-project-read";
const records: Row[] = [
  {
    id: "public",
    status: "completed",
    organization_id: "one",
    visibility: "public",
    workflow_status: "published",
  },
  {
    id: "unlisted",
    organization_id: "one",
    visibility: "unlisted",
    workflow_status: "published",
  },
  {
    id: "members",
    organization_id: "one",
    visibility: "organization_only",
    workflow_status: "published",
  },
  {
    id: "draft",
    organization_id: "one",
    visibility: "public",
    workflow_status: "draft",
  },
  {
    id: "legacy-public",
    organization_id: "one",
    visibility: "public",
    workflow_status: null,
  },
  {
    id: "legacy-members",
    organization_id: "one",
    visibility: "organization_only",
    workflow_status: null,
  },
  {
    id: "legacy-unlisted",
    organization_id: "one",
    visibility: "unlisted",
    workflow_status: null,
  },
  {
    id: "other-org",
    organization_id: "two",
    visibility: "public",
    workflow_status: "published",
  },
];
const troopId = "26bc1fa3-7f83-403c-bde1-2737bb71ca79";
const troopRecords: Row[] = [
  ...records.map((record) => ({
    ...record,
    organization_id: record.organization_id === "one" ? troopId : "two",
    title: "Volunteer project",
    status: "completed",
  })),
  {
    id: "test-colon",
    organization_id: troopId,
    title: "TEST: signup",
    visibility: "unlisted",
    workflow_status: "published",
    status: "completed",
  },
  {
    id: "test-bracket",
    organization_id: troopId,
    title: "[TEST] camp",
    visibility: "unlisted",
    workflow_status: "published",
    status: "completed",
  },
  {
    id: "cancelled",
    organization_id: troopId,
    title: "Cancelled project",
    visibility: "unlisted",
    workflow_status: "published",
    status: "cancelled",
  },
  {
    id: "not-linked",
    organization_id: "",
    title: "Not linked",
    visibility: "unlisted",
    workflow_status: "published",
    status: "completed",
  },
];
type Row = Record<string, string | null>;
// NULL workflow_status counts as published in the projects RLS policies.
const PUBLISHED_WORKFLOW_FILTER =
  "workflow_status.is.null,workflow_status.eq.published";
function client(
  input: Row[] = records,
  options: {
    failAfterFirst?: boolean;
    count?: number;
    cursors?: string[];
  } = {},
) {
  let rows: Row[] = [];
  let cursor: string | null = null;
  let pageSize = 0;
  let countRequested = false;
  const query = {
    select(fields: string, config?: { count: string }) {
      expect(fields).not.toContain("signup_form_schema");
      expect(fields).toContain("can_be_managed_by_staff");
      countRequested = config?.count === "exact";
      return query;
    },
    gt(field: string, after: string) {
      expect(field).toBe("id");
      options.cursors?.push(after);
      cursor = after;
      rows = rows.filter((item) => (item.id ?? "") > after);
      return query;
    },
    limit(requested: number) {
      expect(requested).toBeLessThanOrEqual(500);
      pageSize = requested;
      return query;
    },
    eq: (field: string, value: string) => {
      rows = rows.filter((r) => r[field] === value);
      return query;
    },
    in: (field: string, values: string[]) => {
      rows = rows.filter((r) => values.includes(r[field] ?? ""));
      return query;
    },
    or: (expression: string) => {
      if (expression === PUBLISHED_WORKFLOW_FILTER) {
        rows = rows.filter(
          (row) =>
            row.workflow_status === null || row.workflow_status === "published",
        );
        return query;
      }
      expect(expression).toBe(
        "visibility.in.(public,organization_only),and(visibility.eq.unlisted,status.neq.cancelled,title.not.ilike.TEST:*,title.not.ilike.[TEST]*)",
      );
      rows = rows.filter(
        (row) =>
          ["public", "organization_only"].includes(row.visibility ?? "") ||
          (row.visibility === "unlisted" &&
            row.status !== "cancelled" &&
            !/^(TEST:|\[TEST\])/i.test(row.title ?? "")),
      );
      return query;
    },
    order(field: string) {
      expect(field).toBe("id");
      rows.sort((a, b) => ((a.id ?? "") < (b.id ?? "") ? -1 : 1));
      return query;
    },
    then(resolve: (result: unknown) => void) {
      if (cursor && options.failAfterFirst)
        return resolve({ data: null, error: "unavailable" });
      resolve({
        data: rows.slice(0, pageSize),
        error: null,
        count: countRequested ? (options.count ?? rows.length) : null,
      });
    },
  };
  return {
    from: () => {
      rows = input.map((row, index) => ({
        created_at: new Date(Date.UTC(2026, 0, 1) - index * 1000).toISOString(),
        ...row,
      }));
      cursor = null;
      return query;
    },
  } as unknown as Parameters<typeof readOrganizationProjects>[0];
}
test("public organization discovery includes completed public projects and excludes unlisted, drafts and other organizations", async () => {
  expect(
    (await readOrganizationProjects(client(), "one", null)).data?.map(
      (p) => p.id,
    ),
  ).toEqual(["public", "legacy-public"]);
});
test("membership adds member projects without listing unlisted links", async () => {
  expect(
    (await readOrganizationProjects(client(), "one", "member")).data?.map(
      (p) => p.id,
    ),
  ).toEqual(["public", "members", "legacy-public", "legacy-members"]);
});
test("published projects with a null workflow status stay listed and drafts stay hidden", async () => {
  for (const role of [null, "member", "staff", "admin"]) {
    const ids =
      (await readOrganizationProjects(client(), "one", role)).data?.map(
        (p) => p.id,
      ) ?? [];
    expect(ids).toContain("legacy-public");
    expect(ids).not.toContain("draft");
  }
});

test("Troop active member discovery adds real unlisted projects only", async () => {
  expect(
    (
      await readOrganizationProjects(client(troopRecords), troopId, "member")
    ).data?.map((p) => p.id),
  ).toEqual([
    "public",
    "unlisted",
    "members",
    "legacy-public",
    "legacy-members",
    "legacy-unlisted",
  ]);
});
test("Troop nonmember discovery stays public-only", async () => {
  expect(
    (
      await readOrganizationProjects(client(troopRecords), troopId, null)
    ).data?.map((p) => p.id),
  ).toEqual(["public", "legacy-public"]);
});
test("Troop opt-in never carries into another organization", async () => {
  expect(
    (
      await readOrganizationProjects(client(troopRecords), "two", "member")
    ).data?.map((p) => p.id),
  ).toEqual(["other-org"]);
});

test("organization admins and staff see their own unlisted projects", async () => {
  for (const role of ["admin", "staff"]) {
    expect(
      (await readOrganizationProjects(client(), "one", role)).data?.map(
        (p) => p.id,
      ),
    ).toEqual([
      "public",
      "unlisted",
      "members",
      "legacy-public",
      "legacy-members",
      "legacy-unlisted",
    ]);
  }
});
test("admin listing stays inside the organization being viewed", async () => {
  expect(
    (await readOrganizationProjects(client(), "two", "admin")).data?.map(
      (p) => p.id,
    ),
  ).toEqual(["other-org"]);
});
test("Troop admins see every unlisted project they manage", async () => {
  expect(
    (
      await readOrganizationProjects(client(troopRecords), troopId, "admin")
    ).data?.map((p) => p.id),
  ).toEqual([
    "public",
    "unlisted",
    "members",
    "legacy-public",
    "legacy-members",
    "legacy-unlisted",
    "test-colon",
    "test-bracket",
    "cancelled",
  ]);
});

const largeProjectList = Array.from({ length: 1001 }, (_, i) => ({
  ...records[0],
  id: String(1001 - i).padStart(4, "0"),
}));
test("all project pages retain organization and visibility filters, then restore newest first", async () => {
  const cursors: string[] = [];
  const result = await readOrganizationProjects(
    client([...largeProjectList, ...records.slice(1, 4), records[7]], {
      cursors,
    }),
    "one",
    null,
  );
  expect(result.error).toBeNull();
  expect(result.data?.map((row) => row.id)).toEqual(
    largeProjectList.map((row) => row.id),
  );
  expect(cursors).toEqual(["0500", "1000"]);
});

test("a failed later page or changed source never becomes empty or partial success", async () => {
  for (const options of [{ failAfterFirst: true }, { count: 1002 }]) {
    expect(
      await readOrganizationProjects(
        client(largeProjectList, options),
        "one",
        "admin",
      ),
    ).toEqual({ data: null, error: "unavailable" });
  }
});

test("an oversized project list stops after its first bounded page", async () => {
  const cursors: string[] = [];
  expect(
    await readOrganizationProjects(
      client(largeProjectList, { count: 10001, cursors }),
      "one",
      "staff",
    ),
  ).toEqual({ data: null, error: "too_large" });
  expect(cursors).toEqual([]);
});
