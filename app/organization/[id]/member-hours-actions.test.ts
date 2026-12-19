import { parseCsv } from "@/lib/certificates/csv";
import { beforeEach, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));

type Row = Record<string, unknown>;

const ORG_A = "org-a";
const ORG_B = "org-b";
const ADMIN = "admin-1";
const MEMBER = "member-1";
const OTHER_MEMBER = "member-2";

let viewerId = ADMIN;
let failTable: string | null = null;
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
    return page ? rows.slice(page.from, page.to + 1) : rows;
  };
  let page: { from: number; to: number } | null = null;
  const instant = (value: unknown) => Date.parse(String(value));
  const query = {
    select: () => query,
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
    range: (from: number, to: number) => {
      page = { from, to };
      return query;
    },
    maybeSingle: async () => ({
      data: run()[0] ?? null,
      error: table === failTable ? {} : null,
    }),
    gt: (column: string, value: string) => {
      checks.push((row) => String(row[column]) > value);
      return query;
    },
    limit: (limit: number) => {
      page = { from: 0, to: limit - 1 };
      return query;
    },
    overrideTypes: () => query,
    then: (
      resolve: (result: {
        data: Row[];
        error: unknown;
        count: number;
      }) => unknown,
      reject?: (reason: unknown) => unknown,
    ) =>
      Promise.resolve({
        data: run(),
        error: table === failTable ? {} : null,
        count: (tables[table] ?? []).filter((row) =>
          checks.every((check) => check(row)),
        ).length,
      }).then(resolve, reject),
  };
  return query;
}

let needsChallenge = false;
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({
    requiresMfa: needsChallenge,
    user: { id: viewerId },
    error: null,
  }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from,
  }),
}));

const { getOrganizationMembers, exportOrganizationMembers } =
  await import("./admin/server/members");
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
  needsChallenge = false;
  viewerId = ADMIN;
  failTable = null;
  certificateFilters = [];
  tables = {
    organization_members: [
      {
        status: "active",
        organization_id: ORG_A,
        user_id: ADMIN,
        role: "admin",
      },
      {
        status: "active",
        organization_id: ORG_A,
        user_id: MEMBER,
        role: "member",
      },
      {
        status: "active",
        organization_id: ORG_A,
        user_id: OTHER_MEMBER,
        role: "member",
      },
    ],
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
    user_id: ADMIN,
    role: "admin",
    status: "active",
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
    "Active staff access required",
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

test("inactive and ordinary members have no staff directory, totals, other histories or exports", async () => {
  for (const [user, status] of [
    [ADMIN, "inactive"],
    [MEMBER, "active"],
    [ADMIN, "suspended"],
  ]) {
    viewerId = user;
    tables.organization_members.find((row) => row.user_id === user)!.status =
      status;
    await expect(getOrganizationMembers(ORG_A)).rejects.toThrow("Active staff");
    expect((await getMemberVolunteerHours(ORG_A)).error).toBe(
      "Active staff access required",
    );
    expect((await getMemberEventDetails(ORG_A, OTHER_MEMBER)).error).toBe(
      "Permission denied",
    );
    expect((await exportMemberHours(ORG_A)).error).toBe(
      "Admin access required",
    );
  }
  expect(certificateFilters).toHaveLength(0);
  viewerId = MEMBER;
  expect((await getMemberEventDetails(ORG_A, MEMBER)).totalHours).toBe(3.5);
});

test("staff read complete, visible directory rows in the selected organization only", async () => {
  tables.organization_members[0].role = "staff";
  const rows = Array.from({ length: 1011 }, (_, index) => ({
    id: String(index).padStart(6, "0"),
    user_id: "member-" + index,
    organization_id: ORG_A,
    status: "active",
    role: "member",
    is_visible: index > 0,
    profiles: { email: "member-" + index + "@example.test" },
  }));
  tables.organization_members.push(...rows, {
    ...rows[3],
    id: "other",
    organization_id: ORG_B,
  });
  const people = await getOrganizationMembers(ORG_A);
  expect(people).toHaveLength(1010);
  expect(people.at(-1)?.email).toBe("member-1010@example.test");
  expect(
    (await getMemberVolunteerHours(ORG_A)).memberHours[MEMBER].totalHours,
  ).toBe(3.5);
  expect((await exportMemberHours(ORG_A)).error).toBe("Admin access required");
});

test("a certificate beyond the first thousand projects is included in both views", async () => {
  tables.projects = Array.from({ length: 1031 }, (_, index) => ({
    id: String(index).padStart(4, "0"),
    organization_id: ORG_A,
  }));
  tables.certificates = [certificate({ id: "last", project_id: "1030" })];
  expect(
    (await getMemberVolunteerHours(ORG_A)).memberHours[MEMBER].totalHours,
  ).toBe(2);
  expect((await getMemberEventDetails(ORG_A, MEMBER)).events[0]?.id).toBe(
    "last",
  );
});

test("failed projects and certificate pages cannot produce empty or zero-valued exports", async () => {
  tables.organization_members.forEach((row, i) => {
    row.id = String(i);
  });
  for (const failed of ["projects", "certificates"]) {
    failTable = failed;
    expect((await getMemberVolunteerHours(ORG_A)).error).toBeTruthy();
    expect((await getMemberEventDetails(ORG_A, MEMBER)).error).toBeTruthy();
    expect(await exportMemberHours(ORG_A)).toEqual({
      error: "Failed to fetch volunteer hours",
    });
  }
  failTable = "organization_members";
  await expect(getOrganizationMembers(ORG_A)).rejects.toThrow("Active staff");
  expect((await getMemberVolunteerHours(ORG_A)).error).toBeTruthy();
});

test("the server export uses the same safe CSV cells as the member view", async () => {
  tables.organization_members.forEach((row, i) => {
    row.id = String(i);
    row.profiles = { full_name: 'Pat, "Sam"', username: "=sample" };
  });
  const result = await exportMemberHours(ORG_A);
  expect(result.csvData).toContain('"Pat, ""Sam"""');
  expect(result.csvData).toContain("'=sample");
  expect(result.csvData).toContain("3h 30m");
});

test("CSV exports all authorized pages, with safe quoted fields and optional inactive members", async () => {
  const sample = {
    organization_id: ORG_A,
    role: "member",
    status: "active",
    is_visible: true,
    joined_at: "2026-12-01T16:00:00Z",
  };
  tables.organization_members.push(
    ...Array.from({ length: 1003 }, (_, index) => ({
      ...sample,
      id: "m" + String(index).padStart(5, "0"),
      profiles: {
        id: "account-" + index,
        username: "@unsafe",
        full_name: '=Example, "two"\nlines',
        email: "contact-" + index + "@example.test",
      },
    })),
    { ...sample, id: "other", organization_id: ORG_B },
    { ...sample, id: "hidden", is_visible: false },
    { ...sample, id: "inactive", status: "inactive" },
    { ...sample, id: "past", status: "removed" },
  );
  const active = await exportOrganizationMembers(ORG_A);
  expect(active.count).toBe(1003);
  const rows = parseCsv(active.csv!, { strict: true });
  expect(rows[0]).toEqual([
    "id",
    "user_id",
    "role",
    "username",
    "full_name",
    "email",
    "joined_at",
    "status",
  ]);
  expect(rows).toHaveLength(1004);
  expect(rows.at(-1)).toEqual([
    "m01002",
    "account-1002",
    "member",
    "'@unsafe",
    '\'=Example, "two"\nlines',
    "contact-1002@example.test",
    "2026-12-01T16:00:00.000Z",
    "active",
  ]);
  expect(active.csv).not.toContain("inactive");
  const all = await exportOrganizationMembers(ORG_A, true);
  expect(all.count).toBe(1004);
  expect(all.csv).toContain("inactive");
  expect(all.csv).not.toMatch(/past|hidden|other/);
});
test("a staff reader, inactive admin or failed read never receives a member file", async () => {
  for (const role of ["staff", "member"]) {
    tables.organization_members[0].role = role;
    expect((await exportOrganizationMembers(ORG_A)).error).toContain("admin");
  }
  tables.organization_members[0].role = "admin";
  tables.organization_members[0].status = "inactive";
  expect((await exportOrganizationMembers(ORG_A)).csv).toBeUndefined();
  tables.organization_members[0].status = "active";
  failTable = "organization_members";
  expect((await exportOrganizationMembers(ORG_A)).csv).toBeUndefined();
  failTable = null;
  expect((await exportOrganizationMembers(ORG_A)).error).toContain(
    "No visible",
  );
  expect(
    (await exportOrganizationMembers(ORG_A, "false" as unknown as boolean)).csv,
  ).toBeUndefined();
});

test("a pending MFA challenge cannot read or export membership or hours", async () => {
  needsChallenge = true;
  await expect(getOrganizationMembers(ORG_A)).rejects.toThrow("Sign in");
  expect((await exportOrganizationMembers(ORG_A)).csv).toBeUndefined();
  expect((await getMemberVolunteerHours(ORG_A)).error).toBeTruthy();
  expect((await getMemberEventDetails(ORG_A, MEMBER)).events).toEqual([]);
  expect((await exportMemberHours(ORG_A)).error).toBeTruthy();
  expect(certificateFilters).toEqual([]);
});
