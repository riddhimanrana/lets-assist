import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let fail: string | null;
let truncate: string | null;
const chunks: number[] = [];
const calls: string[] = [];
const client = {
  from(table: string) {
    calls.push(table);
    let rows = [...(tables[table] ?? [])];
    let size = 1000;
    const q = {
      select: (fields: string) => {
        expect(fields).not.toContain("*");
        return q;
      },
      eq: (key: string, x: unknown) => {
        if (key !== "certificates.user_id")
          rows = rows.filter((row) => row[key] === x);
        return q;
      },
      in: (key: string, x: unknown[]) => {
        if (key === "id") chunks.push(x.length);
        rows = rows.filter((row) => x.includes(row[key]));
        return q;
      },
      gt: (key: string, value: string) => {
        rows = rows.filter((row) => String(row[key]) > value);
        return q;
      },
      order: (key: string) => {
        rows.sort((a, b) => String(a[key]).localeCompare(String(b[key])));
        return q;
      },
      limit: (limit: number) => {
        size = limit;
        return q;
      },
      then: (resolve: (result: unknown) => unknown) =>
        Promise.resolve({
          data: rows.slice(0, truncate === table ? 0 : size),
          error: fail === table ? new Error("offline") : null,
          count: rows.length,
        }).then(resolve),
    };
    return q;
  },
} as unknown as SupabaseClient;

mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/admin", () => ({ getAdminClient: () => client }));
mock.module("@/lib/plugins/resolve-org-plugins", () => ({
  resolveOrganizationPluginExperiences: async (ids: string[], mode: string) => {
    expect(mode).toBe("throw");
    if (fail === "plugins") throw Error("Plugin lookup offline");
    return ids.includes("restricted")
      ? [
          {
            organizationId: "restricted",
            experience: { profileMembership: "hidden" },
          },
        ]
      : [];
  },
}));
const { readAttendance, readCreated, readMemberships } =
  await import("./profile-activity");
const now = new Date("2026-12-17T22:00:00Z");
const visitor = { userId: "volunteer", owner: false };
const owner = { ...visitor, owner: true };
const project = (id: string, overrides: Row = {}) => ({
  id,
  creator_id: "volunteer",
  title: "Project " + id,
  location: "Community garden",
  description: "<p>Plant trees</p>",
  status: "upcoming",
  workflow_status: "published",
  created_at: "2025-11-02T08:00:00Z",
  event_type: "oneTime",
  project_timezone: "America/Los_Angeles",
  schedule: {
    oneTime: { date: "2025-12-31", startTime: "16:00", endTime: "18:00" },
  },
  visibility: "public",
  show_attendees_publicly: true,
  ...overrides,
});
const start = "2026-01-01T00:00:00Z";
const end = "2026-01-01T01:06:00Z";
const signup = (id: string, overrides: Row = {}) => ({
  id,
  project_id: id,
  schedule_id: "oneTime",
  status: "approved",
  check_in_time: null,
  check_out_time: null,
  user_id: visitor.userId,
  certificates: [],
  ...overrides,
});
const award = (id: string, overrides: Row = {}) => ({
  id: "c" + id,
  type: "verified",
  user_id: "volunteer",
  project_id: id,
  signup_id: id,
  schedule_id: "default",
  credited_minutes: 41,
  event_start: start,
  event_end: end,
  ...overrides,
});
beforeEach(() => {
  tables = {};
  fail = null;
  truncate = null;
  chunks.length = 0;
  calls.length = 0;
});
afterAll(() => mock.restore());

test("recorded shifts count once per project with whole credited minutes, a local month and no raw attendance", async () => {
  tables.projects = [project("one"), project("two"), project("three")];
  tables.project_signups = [
    signup("one", { certificates: [award("one")] }),
    signup("oneB", {
      project_id: "one",
      certificates: [
        award("oneB", {
          project_id: "one",
          type: null,
          credited_minutes: null,
        }),
      ],
    }),
    signup("two", { check_in_time: start, check_out_time: end }),
    signup("three", { status: "attended" }),
  ];
  const result = await readAttendance(client, visitor, now);
  expect(result.projects).toHaveLength(3);
  expect(result.minutes).toBe(107);
  expect(result.projects[0]).toMatchObject({
    id: "one",
    attendedMonth: "December 2025",
    description: "Plant trees",
    minutes: 107,
    status: "completed",
  });
  expect(JSON.stringify(result)).not.toMatch(
    /check_in|certificates|00:00:00Z|signup_id|attendedAt|project_timezone|schedule_id/,
  );
});
test("future, canceled, rejected, pending, incomplete, private and draft attendance never leak as shared activity", async () => {
  const hidden = ["cancelled", "rejected", "pending"];
  tables.project_signups = hidden.map((status) =>
    signup(status, { status, certificates: [award(status)] }),
  );
  tables.project_signups.push(
    signup("future", { status: "attended" }),
    signup("private", { certificates: [award("private")] }),
    signup("draft", { status: "attended" }),
    signup("hidden", { status: "attended" }),
    signup("unlisted", { status: "attended" }),
    signup("normal"),
    signup("start", { check_in_time: start }),
    signup("wrong", { check_in_time: end, check_out_time: start }),
    signup("later", { check_in_time: start, check_out_time: "2030-01-01" }),
    signup("canceled-project", { status: "attended" }),
  );
  const overrides: Record<string, Row> = {
    future: {
      schedule: {
        oneTime: { date: "2032-01-01", startTime: "10:00", endTime: "11:00" },
      },
    },
    private: { show_attendees_publicly: false },
    hidden: { visibility: "organization_only" },
    unlisted: { visibility: "unlisted" },
    draft: { workflow_status: "draft" },
    "canceled-project": { status: "cancelled" },
  };
  tables.projects = tables.project_signups.map((s) =>
    project(String(s.id), overrides[String(s.id)]),
  );
  expect(await readAttendance(client, visitor, now)).toEqual({
    minutes: 0,
    projects: [],
  });
  const full = await readAttendance(client, owner, now);
  expect(full.projects.map((p) => p.id).sort()).toEqual([
    "hidden",
    "private",
    "unlisted",
  ]);
  expect(full.minutes).toBe(41);
  expect((await readCreated(client, visitor, now)).map((p) => p.id)).toContain(
    "private",
  );
  expect(
    (await readCreated(client, owner, now)).map((p) => p.id),
  ).not.toContain("draft");
});
test("only a matching issued award can supply minutes or prove attendance", async () => {
  tables.projects = [project("a")];
  for (const patch of [
    { signup_id: "other" },
    { schedule_id: "other" },
    { user_id: "other" },
    { project_id: "other" },
    { type: "self-reported" },
    { credited_minutes: 0 },
    { event_end: "2028-01-01" },
    { credited_minutes: -1 },
  ]) {
    tables.project_signups = [
      signup("a", { certificates: [award("a", patch)] }),
    ];
    expect(await readAttendance(client, visitor, now)).toEqual({
      minutes: 0,
      projects: [],
    });
  }
});
test("a long history is complete beyond the API limit and project URLs stay bounded", async () => {
  const ids = Array.from({ length: 1007 }, (_, i) =>
    String(i).padStart(6, "0"),
  );
  tables.projects = ids.map((id) => project(id));
  tables.project_signups = ids.map((id) => signup(id, { status: "attended" }));
  expect((await readAttendance(client, visitor, now)).projects).toHaveLength(
    ids.length,
  );
  expect(chunks).toEqual([200, 200, 200, 200, 200, 7]);
  expect(await readCreated(client, visitor, now)).toHaveLength(ids.length);
  truncate = "project_signups";
  await expect(readAttendance(client, visitor, now)).rejects.toThrow();
  truncate = "projects";
  await expect(readAttendance(client, visitor, now)).rejects.toThrow();
  fail = "projects";
  await expect(readCreated(client, visitor, now)).rejects.toThrow();
});
test("directory visibility and plugin privacy both apply, including when plugin resolution fails", async () => {
  const names = ["listed", "restricted", "closed", "personal"];
  tables.organization_public_read_model = names.map((id) => ({
    id,
    name: id,
    show_members_publicly: id !== "closed",
    public_member_count: 1,
  }));
  tables.organization_members = names.map((id) => ({
    id,
    organization_id: id,
    user_id: "volunteer",
    role: "member",
    status: "active",
  }));
  tables.organization_public_member_read_model =
    tables.organization_members.slice(0, 3);
  const shared = await readMemberships(client, visitor);
  expect(shared.map((m) => m.organization.name)).toEqual(["listed"]);
  expect(calls).not.toContain("organization_members");
  expect(await readMemberships(client, owner)).toHaveLength(4);
  fail = "plugins";
  await expect(readMemberships(client, visitor)).rejects.toThrow();
});
