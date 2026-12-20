import { beforeEach, expect, mock, test } from "bun:test";

type Row = Record<string, unknown>;

const ORG_A = "org-a";
const ORG_B = "org-b";
const ADMIN = "admin-1";
const MEMBER = "member-1";
const OTHER_MEMBER = "member-2";

let viewerId = ADMIN;
let failedRead: string | null = null;
const publicLookups: string[][] = [];
const restrictedLookups: string[][] = [];
let tables: Record<string, Row[]> = {};
let certificateFilters: { column: string; values: unknown[] }[] = [];

/** An in-memory stand-in that applies the filters a query asks for. */
function from(table: string) {
  const checks: ((row: Row) => boolean)[] = [];
  let sort: { column: string; ascending: boolean } | null = null;
  const run = () => {
    const rows = (tables[table] ?? []).filter((row) =>
      checks.every((check) => check(row)),
    );
    if (sort) {
      const { column, ascending } = sort;
      rows.sort(
        (a, b) =>
          (ascending ? 1 : -1) *
          String(a[column]).localeCompare(String(b[column])),
      );
    }
    return rows;
  };
  let limit = 1000;
  let exact = false;
  const instant = (value: unknown) => Date.parse(String(value));
  const query = {
    select: (_fields: string, options?: { count?: string }) => {
      exact = options?.count === "exact";
      return query;
    },
    or: (filter: string) => {
      expect(filter).toBe("status.is.null,status.neq.removed");
      checks.push((row) => row.status !== "removed");
      return query;
    },
    gt: (column: string, value: string) => {
      checks.push((row) => String(row[column]) > value);
      return query;
    },
    eq: (column: string, value: unknown) => {
      checks.push((row) => row[column] === value);
      return query;
    },
    in: (column: string, values: unknown[]) => {
      if (table === "certificates") certificateFilters.push({ column, values });
      checks.push((row) => values.includes(row[column]));
      return query;
    },
    gte: (column: string, value: string) => {
      checks.push((row) => instant(row[column]) >= instant(value));
      return query;
    },
    lt: (column: string, value: string) => {
      checks.push((row) => instant(row[column]) < instant(value));
      return query;
    },
    // The first ordering decides the result; later ones only break ties.
    order: (column: string, options?: { ascending: boolean }) => {
      sort ??= { column, ascending: options?.ascending ?? true };
      return query;
    },
    limit: (size: number) => {
      limit = Math.min(size, 1000);
      return query;
    },
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (
      resolve: (result: {
        data: Row[];
        error: string | null;
        count: number | null;
      }) => unknown,
      reject?: (reason: unknown) => unknown,
    ) => {
      const rows = run();
      return Promise.resolve({
        data: rows.slice(0, limit),
        count: exact ? rows.length : null,
        error: failedRead === table ? "unavailable" : null,
      }).then(resolve, reject);
    },
  };
  return query;
}

mock.module("server-only", () => ({}));

mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: viewerId } } }) },
    from,
  }),
}));

mock.module("@/lib/profile/public", () => ({
  getPublicProfilesByIds: async (ids: string[]) => {
    publicLookups.push(ids);
    return {
      data: ids
        .filter((id) => id !== MEMBER)
        .map((id) => ({
          id,
          username: id,
          email: "hidden@example.test",
          trusted_member: false,
        })),
      error: null,
    };
  },
}));
mock.module("@/lib/profile/visible", () => ({
  getOrganizationMemberProfiles: async (
    organizationId: string,
    ids: string[],
  ) => {
    expect(organizationId).toBe(ORG_A);
    restrictedLookups.push(ids);
    return {
      data: ids.map((id) => ({
        id,
        username: id,
        full_name: "Fictional student",
        email: "private@example.test",
      })),
      error: null,
    };
  },
}));

const { getOrganizationMembers, exportOrganizationMembers } =
  await import("./admin/server/members");
const { readVisibleRoster } = await import("./member-roster-profiles");
const { getMemberEventDetails, getMemberVolunteerHours, exportMemberHours } =
  await import("./member-hours-actions");

const certificate = (row: Row): Row => ({
  user_id: MEMBER,
  project_title: "Park cleanup",
  event_start: "2026-09-19T16:00:00Z",
  event_end: "2026-09-19T18:00:00Z",
  credited_minutes: 120,
  issued_at: "2026-09-20T00:00:00Z",
  is_certified: true,
  organization_name: "Example Club",
  type: "verified",
  ...row,
});

beforeEach(() => {
  viewerId = ADMIN;
  failedRead = null;
  publicLookups.length = 0;
  restrictedLookups.length = 0;
  certificateFilters = [];
  tables = {
    organization_members: [
      { organization_id: ORG_A, user_id: ADMIN, role: "admin" },
      { organization_id: ORG_A, user_id: MEMBER, role: "member" },
      { organization_id: ORG_A, user_id: OTHER_MEMBER, role: "member" },
    ].map((row, index) => ({
      ...row,
      id: "membership-" + index,
      status: "active",
      is_visible: true,
      joined_at: "2025-01-10T00:00:00Z",
    })),
    projects: [
      { id: "a-park", organization_id: ORG_A, title: "Park cleanup" },
      // Renamed after its hours were published as "Trail day".
      { id: "a-trail", organization_id: ORG_A, title: "Spring trail day" },
      { id: "b-park", organization_id: ORG_B, title: "Park cleanup" },
    ],
    certificates: [
      certificate({ id: "cert-a-park", project_id: "a-park" }),
      certificate({
        id: "cert-b-park",
        project_id: "b-park",
        credited_minutes: 600,
        organization_name: "Another Club",
        issued_at: "2026-09-25T00:00:00Z",
      }),
      certificate({
        id: "cert-a-trail",
        project_id: "a-trail",
        project_title: "Trail day",
        credited_minutes: 90,
        issued_at: "2026-09-22T00:00:00Z",
      }),
      // Self-reported hours never carry a project, whatever title was typed.
      certificate({
        id: "cert-self",
        project_id: null,
        type: "self-reported",
        is_certified: false,
        credited_minutes: 300,
        issued_at: "2026-09-26T00:00:00Z",
      }),
      certificate({
        id: "cert-other-member",
        user_id: OTHER_MEMBER,
        project_id: "a-park",
        credited_minutes: 45,
      }),
    ],
  };
});

test("member totals follow project ids, not titles shared with another organization", async () => {
  const { memberHours, error } = await getMemberVolunteerHours(ORG_A);
  expect(error).toBeUndefined();
  // 120 + 90 minutes: the same-titled project in the other organization (600)
  // and the self-reported entry (300) are not this organization's hours.
  expect(memberHours[MEMBER]).toEqual({
    userId: MEMBER,
    totalHours: 3.5,
    eventCount: 2,
    lastEventDate: "2026-09-22T00:00:00Z",
  });
  expect(memberHours[OTHER_MEMBER].totalHours).toBe(0.75);
  expect(Object.keys(memberHours).sort()).toEqual([MEMBER, OTHER_MEMBER]);
  expect(certificateFilters).toEqual([
    { column: "project_id", values: ["a-park", "a-trail"] },
  ]);
});

test("a renamed project keeps its hours and the other organization keeps its own", async () => {
  const orgA = await getMemberEventDetails(ORG_A, MEMBER);
  expect(orgA.error).toBeUndefined();
  expect(orgA.events.map((event) => [event.id, event.projectTitle])).toEqual([
    ["cert-a-trail", "Trail day"],
    ["cert-a-park", "Park cleanup"],
  ]);
  expect(orgA.totalHours).toBe(3.5);

  tables.organization_members.push({
    organization_id: ORG_B,
    status: "active",
    user_id: ADMIN,
    role: "admin",
  });
  const orgB = await getMemberEventDetails(ORG_B, MEMBER);
  expect(orgB.events.map((event) => event.id)).toEqual(["cert-b-park"]);
  expect(orgB.totalHours).toBe(10);
  expect(certificateFilters.map((filter) => filter.column)).toEqual([
    "project_id",
    "project_id",
  ]);
});

test("date ranges and viewing permissions are unchanged", async () => {
  const range = {
    from: new Date("2026-09-21T00:00:00Z"),
    to: new Date("2026-09-23T00:00:00Z"),
  };
  const totals = await getMemberVolunteerHours(ORG_A, range);
  expect(totals.memberHours).toEqual({
    [MEMBER]: {
      userId: MEMBER,
      totalHours: 1.5,
      eventCount: 1,
      lastEventDate: "2026-09-22T00:00:00Z",
    },
  });
  const details = await getMemberEventDetails(ORG_A, MEMBER, range);
  expect(details.events.map((event) => event.id)).toEqual(["cert-a-trail"]);

  viewerId = OTHER_MEMBER;
  expect(await getMemberEventDetails(ORG_A, MEMBER)).toEqual({
    events: [],
    totalHours: 0,
    error: "Permission denied",
  });
  viewerId = "outsider";
  expect((await getMemberVolunteerHours(ORG_A)).error).toBe(
    "Active organization staff access is required.",
  );
});

test("an organization without projects reads no certificates", async () => {
  tables.projects = tables.projects.filter(
    (project) => project.organization_id !== ORG_A,
  );
  expect(await getMemberVolunteerHours(ORG_A)).toEqual({ memberHours: {} });
  expect(await getMemberEventDetails(ORG_A, MEMBER)).toEqual({
    events: [],
    totalHours: 0,
  });
  expect(certificateFilters).toEqual([]);
});

test("many projects are read in bounded requests and merged newest first", async () => {
  const projectIds = Array.from(
    { length: 250 },
    (_, index) => `bulk-${String(index).padStart(3, "0")}`,
  );
  tables.projects = projectIds.map((id) => ({
    id,
    organization_id: ORG_A,
    title: "Weekly service",
  }));
  tables.certificates = [
    certificate({
      id: "cert-first-request",
      project_id: projectIds[0],
      issued_at: "2026-09-01T00:00:00Z",
    }),
    certificate({
      id: "cert-second-request",
      project_id: projectIds[249],
      credited_minutes: 30,
      issued_at: "2026-09-02T00:00:00Z",
    }),
    certificate({
      id: "cert-first-request-newest",
      project_id: projectIds[199],
      credited_minutes: 60,
      issued_at: "2026-09-03T00:00:00Z",
    }),
  ];
  const details = await getMemberEventDetails(ORG_A, MEMBER);
  expect(details.events.map((event) => event.id)).toEqual([
    "cert-first-request-newest",
    "cert-second-request",
    "cert-first-request",
  ]);
  expect(details.totalHours).toBe(3.5);
  expect(certificateFilters.map((filter) => filter.values.length)).toEqual([
    200, 50,
  ]);

  const totals = await getMemberVolunteerHours(ORG_A);
  expect(totals.memberHours[MEMBER]).toEqual({
    userId: MEMBER,
    totalHours: 3.5,
    eventCount: 3,
    lastEventDate: "2026-09-03T00:00:00Z",
  });
});

test("an organization with more than 1,000 certificates counts every one", async () => {
  // One request returns at most 1,000 rows; a large organization passes that after
  // a handful of events, so the totals must come from every page.
  tables.certificates = Array.from({ length: 2150 }, (_, index) =>
    certificate({
      id: `cert-${String(index).padStart(5, "0")}`,
      project_id: "a-park",
      user_id: index % 2 === 0 ? MEMBER : OTHER_MEMBER,
      credited_minutes: 60,
    }),
  );
  const { memberHours, error } = await getMemberVolunteerHours(ORG_A);
  expect(error).toBeUndefined();
  expect(memberHours[MEMBER].eventCount).toBe(1075);
  expect(memberHours[MEMBER].totalHours).toBe(1075);
  expect(memberHours[OTHER_MEMBER].eventCount).toBe(1075);

  const details = await getMemberEventDetails(ORG_A, MEMBER);
  expect(details.error).toBeUndefined();
  expect(details.events).toHaveLength(1075);
});

test.each([
  ["admin", "inactive"],
  ["staff", "inactive"],
  ["admin", "removed"],
  ["admin", null],
  ["member", "active"],
])(
  "a %s with status %s cannot read the staff directory or export another student's hours",
  async (role, status) => {
    Object.assign(tables.organization_members[0], { role, status });
    expect((await getMemberVolunteerHours(ORG_A)).error).toBeDefined();
    expect((await getMemberEventDetails(ORG_A, MEMBER)).error).toBeDefined();
    expect((await exportMemberHours(ORG_A)).csvData).toBeUndefined();
    expect((await exportOrganizationMembers(ORG_A)).csv).toBeUndefined();
    await expect(getOrganizationMembers(ORG_A)).rejects.toThrow();
    expect(certificateFilters).toHaveLength(0);
  },
);

test("a student may read their own event history and never another student's", async () => {
  viewerId = MEMBER;
  expect((await getMemberEventDetails(ORG_A, MEMBER)).totalHours).toBe(3.5);
  expect((await getMemberEventDetails(ORG_A, OTHER_MEMBER)).error).toBe(
    "Permission denied",
  );
});

test("staff can see visible directory rows and their hours, with no admin export or cross-club access", async () => {
  tables.organization_members[0].role = "staff";
  tables.organization_members[1].profiles = [
    { id: MEMBER, email: "member@example.test" },
  ];
  tables.organization_members[2].is_visible = false;
  const rows = await getOrganizationMembers(ORG_A);
  expect(rows.map((r) => r.id)).toEqual(["membership-0", "membership-1"]);
  expect(rows[1].email).toBe("member@example.test");
  expect(
    (await getMemberVolunteerHours(ORG_A)).memberHours[MEMBER].totalHours,
  ).toBe(3.5);
  expect((await exportOrganizationMembers(ORG_A)).error).toBeDefined();
  await expect(getOrganizationMembers(ORG_B)).rejects.toThrow();
  expect((await getMemberVolunteerHours(ORG_B)).error).toBeDefined();
});

test("the last project on a second API page still contributes to the roster and details", async () => {
  tables.projects = Array.from({ length: 1001 }, (_, i) => ({
    id: "project-" + String(i).padStart(5, "0"),
    organization_id: ORG_A,
  }));
  tables.certificates = [
    certificate({ id: "late", project_id: "project-01000" }),
  ];
  expect(
    (await getMemberVolunteerHours(ORG_A)).memberHours[MEMBER].totalHours,
  ).toBe(2);
  expect(
    (await getMemberEventDetails(ORG_A, MEMBER)).events.map((e) => e.id),
  ).toEqual(["late"]);
  expect(certificateFilters.every((f) => f.values.length <= 200)).toBe(true);
});

test.each(["projects", "certificates"])(
  "a failed %s read never exports a misleading zero",
  async (table) => {
    failedRead = table;
    expect((await getMemberVolunteerHours(ORG_A)).error).toBeDefined();
    expect((await getMemberEventDetails(ORG_A, MEMBER)).error).toBeDefined();
    const result = await exportMemberHours(ORG_A);
    expect(result.error).toBeDefined();
    expect(result.csvData).toBeUndefined();
  },
);

test("both CSV exports preserve quoted text and neutralize formulas", async () => {
  tables.organization_members[1].profiles = {
    id: MEMBER,
    username: "@sam",
    full_name: '=School, "Club"\nNew',
    email: "+sam@example.test",
  };
  const roster = await exportOrganizationMembers(ORG_A);
  expect(roster.csv).toContain(
    `'@sam,"'=School, ""Club""\nNew",'+sam@example.test`,
  );
  const hours = await exportMemberHours(ORG_A);
  expect(hours.csvData).toContain(
    `"'=School, ""Club""\nNew",'@sam,member,3h 30m,2`,
  );
});

const loadRoster = (viewerRole: string | null) =>
  readVisibleRoster({
    client: { from } as unknown as Parameters<
      typeof readVisibleRoster
    >[0]["client"],
    organizationId: ORG_A,
    viewerId: viewerRole ? ADMIN : undefined,
    viewerRole,
    remote: false,
  });

test("public rows come only from the public view, with no private lookup or extra profile fields", async () => {
  tables.organization_public_member_read_model =
    tables.organization_members.slice(1);
  const roster = await loadRoster(null);
  expect(roster.map((r) => r.id)).toEqual(["membership-1", "membership-2"]);
  expect(roster[0].profiles).toBeNull();
  expect(JSON.stringify(roster)).not.toMatch(/hidden@example|trusted_member/);
  expect(restrictedLookups).toHaveLength(0);
});

test("a large roster pages every source and scopes private lookups to missing identities", async () => {
  for (let i = 0; i < 1001; i++)
    tables.organization_members.push({
      ...tables.organization_members[1],
      id: `id-${i}`,
      user_id: `user-${i}`,
    });
  tables.organization_members.push({
    ...tables.organization_members[1],
    id: "id-removed",
    status: "removed",
  });
  const roster = await loadRoster("admin");
  expect(roster.length).toBe(1004);
  expect(roster.find((m) => m.user_id === MEMBER)?.profiles).toMatchObject({
    full_name: "Fictional student",
  });
  expect(JSON.stringify(roster)).not.toContain("private@example.test");
  expect(restrictedLookups).toEqual([[MEMBER]]);
  expect(publicLookups.flat()).toHaveLength(1004);
  expect(publicLookups.every((chunk) => chunk.length <= 200)).toBe(true);
  expect((await getOrganizationMembers(ORG_A)).length).toBe(1004);
  expect((await exportOrganizationMembers(ORG_A)).csv?.split("\n").length).toBe(
    1005,
  );
  expect((await exportMemberHours(ORG_A)).csvData?.split("\n").length).toBe(
    1005,
  );
});
