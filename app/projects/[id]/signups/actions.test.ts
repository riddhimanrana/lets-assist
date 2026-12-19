import { beforeEach, expect, mock, test } from "bun:test";

type Membership = { status: string; role: string };
type Data = Record<string, unknown>;
const baseProject = {
  id: "project",
  organization_id: "group",
  creator_id: "owner",
  title: "Fictional pantry",
  can_be_managed_by_staff: false,
  event_type: "oneTime",
  schedule: {},
  project_timezone: "UTC",
  status: "upcoming",
  pause_signups: false,
  verification_method: "manual",
  enable_volunteer_comments: false,
  waiver_required: false,
  signup_form_schema: null,
};
const baseRow = {
  id: "00001",
  project_id: "project",
  created_at: "2030-05-03",
  schedule_id: "oneTime",
  status: "approved",
  user_id: "volunteer",
  anonymous_id: null,
  profile: {
    full_name: "Volunteer",
    username: "volunteer",
    email: "volunteer@example.org",
  },
};
let actor: string | null;
let project: Data;
let rows: Data[];
let total: number | undefined;
let membership: Membership | null;
let revoke = false;
let failPage = 0;
let queries: string[];
let membershipReads = 0;
let projectReads = 0;

function client(admin: boolean) {
  return {
    from(table: string) {
      const scope = new Map<string, unknown>();
      let columns = "",
        after = "",
        limit = 0,
        exact = false;
      const request = {
        select(fields: string, opts?: { count?: string }) {
          columns = fields;
          exact = opts?.count === "exact";
          return request;
        },
        eq(key: string, value: unknown) {
          scope.set(key, value);
          return request;
        },
        in(key: string, values: string[]) {
          scope.set(key, values.join(","));
          return request;
        },
        order(key: string, opts: { ascending: boolean }) {
          if (key !== "id" || !opts.ascending) throw Error("Cursor order");
          return request;
        },
        limit(n: number) {
          limit = n;
          return request;
        },
        gt(key: string, id: string) {
          if (key !== "id") throw Error("Cursor key");
          after = id;
          return request;
        },
        async maybeSingle() {
          if (table === "projects" && admin && scope.get("id") === "project") {
            projectReads++;
            return { data: project, error: null };
          }
          if (
            table === "organization_members" &&
            !admin &&
            scope.get("organization_id") === "group" &&
            scope.get("user_id") === actor
          ) {
            membershipReads++;
            return {
              data: revoke && membershipReads > 1 ? null : membership,
              error: null,
            };
          }
          throw Error("Missing project or membership scope");
        },
        then(done: (value: unknown) => void) {
          queries.push(columns);
          if (
            table !== "project_signups" ||
            !admin ||
            scope.get("project_id") !== "project" ||
            (columns.includes("check_in_time") &&
              scope.get("status") !== "pending,approved,attended") ||
            !limit ||
            limit > 500 ||
            !!after === exact ||
            failPage === queries.length
          ) {
            return done({ data: null, error: { message: "private failure" } });
          }
          return done({
            data: rows.filter((row) => String(row.id) > after).slice(0, limit),
            count: exact ? (total ?? rows.length) : null,
            error: null,
          });
        },
      };
      return request;
    },
  };
}

mock.module("@/lib/supabase/server", () => ({
  createClient: async () => client(false),
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => client(true),
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({
    user: actor ? { id: actor } : null,
    error: null,
  }),
}));
mock.module("@/lib/safe-console", () => ({ safeConsole: { error: () => {} } }));
const { getOrganizerSignupsWithWaiverStatus: read } = await import("./actions");
beforeEach(() => {
  actor = "owner";
  project = { ...baseProject };
  rows = [{ ...baseRow }];
  total = undefined;
  membership = null;
  revoke = false;
  failPage = 0;
  queries = [];
  membershipReads = 0;
  projectReads = 0;
});

test("no contacts or privileged roster read without active, scoped management", async () => {
  actor = null;
  expect(await read("project")).toEqual({ error: expect.any(String) });
  expect(projectReads).toBe(0);
  actor = "other";
  for (const candidate of [
    null,
    { role: "member", status: "active" },
    { role: "admin", status: "invited" },
    { role: "admin", status: "inactive" },
    { role: "staff", status: "active" },
  ]) {
    membership = candidate;
    expect(await read("project")).toEqual({ error: expect.any(String) });
  }
  membership = { role: "admin", status: "active" };
  project.id = "different";
  expect(await read("project")).toEqual({ error: expect.any(String) });
  expect(queries).toEqual([]);
});

test("delegated staff and active admins get only enabled roster details", async () => {
  rows = [
    {
      ...baseRow,
      volunteer_comment: "disabled",
      response_data: { secret: "disabled" },
      waiver_signature: { id: "ignore" },
      anonymous_signup: { id: "unrelated" },
    },
  ];
  actor = "other";
  membership = { role: "staff", status: "active" };
  project.can_be_managed_by_staff = true;
  for (const role of ["staff", "admin"]) {
    membership.role = role;
    if (role === "admin") project.can_be_managed_by_staff = false;
    const result = await read("project");
    expect(result.project?.id).toBe("project");
    expect(result.project).not.toHaveProperty("creator_id");
    expect(result.signups?.[0]).toMatchObject({
      profile: baseRow.profile,
      volunteer_comment: null,
      response_data: null,
    });
    expect(result.signups?.[0].waiver_signature).toBeUndefined();
    expect(result.signups?.[0].anonymous_signup).toBeUndefined();
    expect(queries.at(-1)).not.toMatch(
      /volunteer_comment|response_data|waiver_signatures/,
    );
  }
});

test("checks project, guest and signup identity and only serializes the signer summary", async () => {
  project.waiver_required = true;
  project.enable_volunteer_comments = true;
  project.signup_form_schema = { fields: [] };
  const guest = {
    id: "guest",
    name: "Fictional",
    email: "guest@example.org",
    project_id: "project",
    confirmed_at: "2030-01-01",
    token: "secret",
  };
  const signature = {
    id: "signature",
    signature_type: "drawn",
    signature_storage_path: "secret",
    upload_storage_path: "secret",
    signature_payload: {
      signers: [
        {
          role_key: "adult",
          signer_name: "Fictional",
          method: "draw",
          timestamp: "2030-01-01",
          field_values: { raw: "secret" },
        },
      ],
    },
  };
  const row = {
    ...baseRow,
    user_id: null,
    anonymous_id: guest.id,
    anonymous_signup: guest,
    volunteer_comment: "Question",
    response_data: { answer: "Yes" },
    waiver_signature: [signature],
  };
  rows = [
    row,
    { ...row, id: "00002", anonymous_signup: { ...guest, id: "other" } },
    {
      ...row,
      id: "00003",
      anonymous_signup: { ...guest, project_id: "other" },
    },
  ];
  const result = await read("project");
  expect(result.signups?.[0]).toMatchObject({
    volunteer_comment: "Question",
    response_data: { answer: "Yes" },
    anonymous_signup: { id: "guest" },
    waiver_signature: {
      signature_payload: null,
      signature_summary: { signerCount: 1 },
    },
  });
  expect(result.signups?.[0].profile).toBeUndefined();
  expect(result.signups?.slice(1).map((r) => r.anonymous_signup)).toEqual([
    undefined,
    undefined,
  ]);
  expect(JSON.stringify(result)).not.toContain("secret");
  expect(queries[0]).not.toMatch(/storage_path|token/);
  rows = [{ ...row, project_id: "other" }];
  expect(await read("project")).toEqual({
    error: expect.stringContaining("changed"),
  });
});

function manyRows() {
  rows = Array.from({ length: 1014 }, (_, i) => ({
    ...baseRow,
    id: String(i).padStart(5, "0"),
  }));
}
test("reads past 1000 and rechecks authorization after pagination", async () => {
  manyRows();
  actor = "other";
  membership = { role: "admin", status: "active" };
  const result = await read("project");
  expect(result.signups).toHaveLength(1014);
  expect(result.signups?.at(-1)?.id).toBe("01013");
  expect(queries).toHaveLength(3);
  expect(membershipReads).toBe(2);
  expect(projectReads).toBe(2);
});
test("discards the entire read after a role change", async () => {
  manyRows();
  actor = "other";
  membership = { role: "admin", status: "active" };
  revoke = true;
  expect(await read("project")).toEqual({
    error: expect.stringContaining("access"),
  });
  expect(membershipReads).toBe(2);
});
test("page failure, count drift and the upper limit never appear as zero or partial counts", async () => {
  manyRows();
  failPage = 2;
  expect(await read("project")).toEqual({
    error: expect.stringContaining("Try again"),
  });
  failPage = 0;
  total = 1015;
  expect(await read("project")).toEqual({
    error: expect.stringContaining("changed"),
  });
  total = 10_001;
  expect(await read("project")).toEqual({
    error: expect.stringContaining("10,000"),
  });
});

const { readAttendanceRoster } = await import("../attendance/roster-read");
function attendanceFixture(date = "2020-01-01") {
  project = {
    ...project,
    schedule: {
      oneTime: { date, startTime: "08:00", endTime: "12:00", volunteers: 2000 },
    },
  };
  rows = rows.map((row) => ({
    ...row,
    check_in_time: null,
    check_out_time: null,
    attendance_revision: 0,
  }));
}

test("the attendance page never fetches contacts while signed out, unauthorized, before opening, or for signup-only projects", async () => {
  attendanceFixture();
  actor = null;
  expect(await readAttendanceRoster("project")).toEqual({
    state: "signed-out",
  });
  actor = "other";
  membership = { role: "admin", status: "inactive" };
  expect(await readAttendanceRoster("project")).toEqual({ state: "denied" });
  actor = "owner";
  attendanceFixture("2299-01-01");
  expect(await readAttendanceRoster("project")).toMatchObject({
    state: "ready",
    roster: { rows: [] },
  });
  attendanceFixture();
  project.verification_method = "signup-only";
  expect(await readAttendanceRoster("project")).toMatchObject({
    state: "ready",
    roster: { rows: [] },
  });
  expect(queries).toEqual([]);
});
test("attendance resolves legacy shifts and returns only the matching volunteer contact, no private answers or IDs", async () => {
  const guest = {
    id: "id-private",
    project_id: "project",
    name: "Guest",
    email: "guest@example.org",
    confirmed_at: null,
    token: "secret",
  };
  rows = [
    {
      ...baseRow,
      schedule_id: "0",
      response_data: { private: "secret" },
      user_id: "private-user",
    },
    {
      ...baseRow,
      id: "00002",
      user_id: null,
      anonymous_id: guest.id,
      anonymous_signup: guest,
    },
    {
      ...baseRow,
      id: "00003",
      user_id: null,
      anonymous_id: guest.id,
      anonymous_signup: {
        ...guest,
        name: "secret",
        project_id: "other",
        confirmed_at: "2020-01-01",
      },
    },
    {
      ...baseRow,
      id: "00004",
      user_id: null,
      anonymous_id: "private",
      anonymous_signup: {
        ...guest,
        name: "secret",
        confirmed_at: "2020-01-01",
      },
    },
  ];
  attendanceFixture();
  const result = await readAttendanceRoster("project");
  if (result.state !== "ready") throw Error("Missing attendance roster");
  expect(result.roster.rows[0]).toMatchObject({
    name: "Volunteer",
    shift: "oneTime",
    guest: false,
    confirmed: true,
    reviewed: false,
  });
  expect(result.roster.rows[1]).toMatchObject({
    name: "Guest",
    guest: true,
    confirmed: false,
    email: guest.email,
  });
  for (const row of result.roster.rows.slice(2))
    expect(row).toMatchObject({ email: "", confirmed: false });
  expect(JSON.stringify(result)).not.toMatch(
    /secret|private|user_id|anonymous_id|creator_id|waiver/,
  );
  expect(queries[0]).not.toMatch(
    /token|response_data|signature|volunteer_comment/,
  );
});

test("a delegated organizer can see all 1,014 active attendance records in order", async () => {
  manyRows();
  attendanceFixture();
  actor = "other";
  membership = { role: "staff", status: "active" };
  project.can_be_managed_by_staff = true;
  const result = await readAttendanceRoster("project");
  if (result.state !== "ready") throw Error("Missing attendance roster");
  expect(result.roster.rows).toHaveLength(1014);
  expect(result.roster.rows.at(-1)?.id).toBe("01013");
  expect(queries).toHaveLength(3);
  expect(membershipReads).toBe(2);
});
test("losing a role mid-read discards every attendance contact", async () => {
  manyRows();
  attendanceFixture();
  actor = "other";
  membership = { role: "admin", status: "active" };
  revoke = true;
  expect(await readAttendanceRoster("project")).toEqual({ state: "denied" });
  expect(membershipReads).toBe(2);
});
test("attendance cannot silently truncate, overrun its limit or leak a row from another project", async () => {
  manyRows();
  attendanceFixture();
  failPage = 2;
  expect(await readAttendanceRoster("project")).toEqual({
    state: "unavailable",
    message: expect.stringContaining("complete"),
  });
  failPage = 0;
  total = 1020;
  expect(await readAttendanceRoster("project")).toEqual({
    state: "unavailable",
    message: expect.stringContaining("changed"),
  });
  total = 10_001;
  expect(await readAttendanceRoster("project")).toEqual({
    state: "unavailable",
    message: expect.stringContaining("10,000"),
  });
  total = undefined;
  rows[42].project_id = "other";
  expect(await readAttendanceRoster("project")).toEqual({
    state: "unavailable",
    message: expect.stringContaining("changed"),
  });
});
