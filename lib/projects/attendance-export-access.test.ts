import { beforeEach, expect, mock, test } from "bun:test";

const projectId = "10000000-0000-4000-8000-000000000019";
const groupId = "10000000-0000-4000-8000-000000000020";
const project = {
  id: projectId,
  organization_id: groupId,
  creator_id: "creator",
  event_type: "oneTime",
  title: "Sample cleanup",
  can_be_managed_by_staff: true,
  published: { oneTime: true },
  project_timezone: "America/Los_Angeles",
  schedule: {
    oneTime: {
      date: "2026-09-19",
      startTime: "09:00",
      endTime: "15:00",
      volunteers: 10,
    },
  },
};
const email = "guest@example.test";
let actor: string | null;
let active: boolean;
let reads: string[];
let finishRead: () => void;

mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async (options: unknown) => {
    expect(options).toMatchObject({
      sensitive: true,
      checkMfa: true,
      requireRegistered: true,
    });
    reads.push("session");
    return { user: actor ? { id: actor } : null, requiresMfa: !actor };
  },
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from(table: string) {
      const filters: Record<string, string> = {};
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          filters[column] = value;
          return query;
        },
        maybeSingle: async () => {
          reads.push(table);
          if (table === "projects") {
            expect(filters).toEqual({ id: projectId });
            return { data: project, error: null };
          }
          expect(table).toBe("organization_members");
          expect(filters).toEqual({
            organization_id: groupId,
            user_id: "admin",
          });
          return {
            data: { role: "admin", status: active ? "active" : "inactive" },
            error: null,
          };
        },
      };
      return query;
    },
  }),
}));
mock.module("./attendance-export-sources", () => ({
  loadAttendanceExportSources: async () => {
    reads.push("private rows");
    finishRead();
    return [
      {
        project,
        signups: [],
        intervals: [],
        certificates: [
          {
            id: "certificate",
            signup_id: null,
            schedule_id: "oneTime",
            user_id: "volunteer",
            volunteer_name: "Example Guest",
            volunteer_email: email,
            event_start: "2026-09-19T16:00:00Z",
            event_end: "2026-09-19T18:00:00Z",
            credited_minutes: 120,
            type: "verified",
            attendance_revision: 0,
          },
        ],
      },
    ];
  },
}));
const { attendanceExportResponse } =
  await import("./attendance-export-service");
const download = () =>
  attendanceExportResponse(
    new Request("https://fixture.invalid/hours?format=csv"),
    "project",
    projectId,
  );
beforeEach(() => {
  actor = "admin";
  active = true;
  reads = [];
  finishRead = () => {};
});

test("a stable actor and active role are confirmed on both sides of the export read", async () => {
  const response = await download();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(await response.text()).toContain(email);
  expect(reads).toEqual([
    "session",
    "projects",
    "organization_members",
    "private rows",
    "session",
    "projects",
    "organization_members",
  ]);
});
test("a missing challenge stops the read before any privileged query", async () => {
  actor = null;
  const response = await download();
  expect(response.status).toBe(401);
  expect(reads).toEqual(["session"]);
});
for (const reason of ["challenge", "switch", "removed"] as const) {
  test("a late " + reason + " blocks file release", async () => {
    finishRead = () => {
      if (reason === "removed") active = false;
      else actor = reason === "challenge" ? null : "different";
    };
    const response = await download();
    expect(reads).toContain("private rows");
    expect(response.status).toBe(reason === "removed" ? 403 : 401);
    expect(response.headers.has("Content-Disposition")).toBe(false);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(await response.text()).not.toContain(email);
  });
}
