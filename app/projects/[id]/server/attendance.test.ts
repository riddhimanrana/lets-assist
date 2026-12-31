import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";
import type { Signup } from "@/types/signup";

type Attendance = Pick<
  Signup,
  | "id"
  | "project_id"
  | "schedule_id"
  | "status"
  | "check_in_time"
  | "check_out_time"
>;

const project = {
  id: "project",
  creator_id: "organizer",
  organization_id: null,
};
const checkIn = "2025-08-01T10:00:00+00:00";
const checkOut = "2025-08-01T11:12:13.123456+00:00";
let signup: Attendance;
let viewer: string | null;
let beforeWrite: Partial<Attendance>;
let attempts: number;
let writes: number;
let failWrite: boolean;
const revalidated: string[] = [];

// Apply each PATCH's filters to the current row, after any competing edit.
async function respond(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : input);
  const params = url.searchParams;
  if (url.pathname === "/rest/v1/projects") {
    return Response.json(
      params.get("id") === "eq." + project.id ? [project] : [],
    );
  }
  if (url.pathname !== "/rest/v1/project_signups") {
    throw new Error("Unexpected table");
  }
  const writing = init?.method === "PATCH";
  if (writing) {
    attempts++;
    Object.assign(signup, beforeWrite);
    if (failWrite)
      return Response.json({ message: "Write failed" }, { status: 409 });
  }
  for (const [column, filter] of params) {
    if (column === "select") continue;
    const value = signup[column as keyof Attendance];
    if (filter === "is.null" && value === null) continue;
    if (filter === "eq." + value) continue;
    if (
      filter === "in.(approved,attended)" &&
      (value === "approved" || value === "attended")
    )
      continue;
    return Response.json([]);
  }
  if (writing) {
    writes++;
    Object.assign(signup, JSON.parse(String(init?.body)));
    // Postgres can return a different timestamp representation than the request.
    if (signup.check_out_time)
      signup.check_out_time = signup.check_out_time.replace(/Z$/, "+00:00");
  }
  const columns = (params.get("select") ?? "").split(",");
  const row = Object.fromEntries(
    columns.map((key) => [key, signup[key as keyof Attendance]]),
  );
  const single =
    new Headers(init?.headers).get("accept") ===
    "application/vnd.pgrst.object+json";
  return Response.json(single ? row : [row]);
}

const db = createClient("https://fixture.invalid", "synthetic", {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  global: { fetch: Object.assign(respond, { preconnect: () => {} }) },
});
mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/server", () => ({ createClient: async () => db }));
mock.module("@/lib/supabase/admin", () => ({ getAdminClient: () => db }));
const getAuthUser = mock(async () => ({
  user: viewer ? { id: viewer } : null,
  error: null,
}));
mock.module("@/lib/supabase/auth-helpers", () => ({ getAuthUser }));
mock.module("next/cache", () => ({
  revalidatePath: (path: string) => revalidated.push(path),
}));

const { checkInParticipant, checkOutParticipant } =
  await import("./attendance");

beforeEach(() => {
  signup = {
    id: "signup",
    project_id: project.id,
    schedule_id: "session",
    status: "attended",
    check_in_time: checkIn,
    check_out_time: null,
  };
  viewer = project.creator_id;
  attempts = writes = 0;
  beforeWrite = {};
  failWrite = false;
  revalidated.length = 0;
  getAuthUser.mockClear();
});
afterAll(() => mock.restore());

test("two overlapping manual checkouts save once and both return the stored timestamp", async () => {
  const results = await Promise.all([
    checkOutParticipant(signup.id),
    checkOutParticipant(signup.id),
  ]);
  expect(attempts).toBe(2);
  expect(writes).toBe(1);
  if (!signup.check_out_time) throw new Error("Checkout was not saved");
  const saved = { success: true, checkOutTime: signup.check_out_time };
  expect(results).toEqual([saved, saved]);
  expect(await checkOutParticipant(signup.id)).toEqual(saved);
  expect(attempts).toBe(2);
  expect(revalidated).toEqual([
    "/projects/project",
    "/projects/project/attendance",
    "/projects/project/hours",
    "/attend/project",
  ]);
});

test("a competing checkout between the read and write wins unchanged", async () => {
  beforeWrite = { check_out_time: checkOut };
  expect(await checkOutParticipant(signup.id)).toEqual({
    success: true,
    checkOutTime: checkOut,
  });
  expect(signup.check_out_time).toBe(checkOut);
  expect(writes).toBe(0);
  expect(revalidated).toEqual([]);
});

test("a retry preserves the first checkout down to its stored precision", async () => {
  signup.check_out_time = checkOut;
  expect(await checkOutParticipant(signup.id)).toEqual({
    success: true,
    checkOutTime: checkOut,
  });
  expect(getAuthUser).toHaveBeenCalledWith({ sensitive: true, checkMfa: true });
  expect(attempts).toBe(0);
});

test("an invalid stored checkout is never overwritten or reported as a success", async () => {
  for (const value of ["invalid", "2025-08-01T09:59:59Z"]) {
    signup.check_out_time = value;
    expect((await checkOutParticipant(signup.id)).success).toBe(false);
    expect(signup.check_out_time).toBe(value);
  }
  expect(attempts).toBe(0);
});

test("overlapping check-ins both succeed with one write and retries are read-only", async () => {
  signup.status = "approved";
  signup.check_in_time = null;
  const results = await Promise.all([
    checkInParticipant(signup.id),
    checkInParticipant(signup.id),
  ]);
  expect(attempts).toBe(2);
  expect(writes).toBe(1);
  expect(signup).toMatchObject({
    status: "attended",
    check_in_time: expect.any(String),
  });
  expect(results).toEqual([{ success: true }, { success: true }]);
  expect(await checkInParticipant(signup.id)).toEqual({ success: true });
  expect(attempts).toBe(2);
  expect(revalidated).toEqual(["/projects/project"]);
});

test("a competing check-in wins even when the signup was already attended", async () => {
  signup.check_in_time = null;
  beforeWrite = { check_in_time: checkIn };
  expect(await checkInParticipant(signup.id)).toEqual({ success: true });
  expect(signup).toMatchObject({ check_in_time: checkIn });
  expect(writes).toBe(0);
});

for (const change of [
  { check_in_time: null },
  { check_in_time: "2025-08-01T10:30:00+00:00" },
  { status: "approved" },
  { status: "cancelled" },
  { schedule_id: "other-session" },
  { project_id: "other-project" },
  { id: "other-signup" },
] satisfies Partial<Attendance>[]) {
  test(`a stale checkout cannot apply after ${JSON.stringify(change)}`, async () => {
    beforeWrite = change;
    expect((await checkOutParticipant(signup.id)).success).toBe(false);
    expect(writes).toBe(0);
    expect(signup.check_out_time).toBeNull();
    expect(revalidated).toEqual([]);
  });

  test(`a different attendance record cannot supply a replay after ${JSON.stringify(change)}`, async () => {
    beforeWrite = { ...change, check_out_time: checkOut };
    const result = await checkOutParticipant(signup.id);
    expect(result.success).toBe(false);
    expect(result.checkOutTime).toBeUndefined();
    expect(writes).toBe(0);
  });
}

test("a stale check-in cannot mark a changed or closed signup attended", async () => {
  signup.status = "approved";
  signup.check_in_time = null;
  for (const change of [
    { status: "attended" },
    { status: "cancelled", check_in_time: checkIn },
    {
      schedule_id: "other-session",
      status: "attended",
      check_in_time: checkIn,
    },
    { check_out_time: checkOut },
  ] satisfies Partial<Attendance>[]) {
    const initial = { ...signup };
    beforeWrite = change;
    expect((await checkInParticipant(signup.id)).success).toBe(false);
    expect(signup).toEqual({ ...initial, ...change });
    signup = initial;
  }
  expect(writes).toBe(0);
});

test("missing, malformed and future check-ins cannot start a checkout", async () => {
  for (const value of [null, "invalid", "2999-01-01T10:00:00Z"]) {
    signup.check_in_time = value;
    expect(await checkOutParticipant(signup.id)).toEqual({
      success: false,
      error: value
        ? "The recorded check-in time is invalid"
        : "Cannot check out before check-in",
    });
  }
  expect(attempts).toBe(0);
});

test("ineligible signups cannot be marked attended or reported as successful", async () => {
  for (const status of ["pending", "rejected", "cancelled"] as const) {
    signup.status = status;
    signup.check_in_time = null;
    expect((await checkInParticipant(signup.id)).success).toBe(false);
    signup.check_in_time = checkIn;
    expect((await checkInParticipant(signup.id)).success).toBe(false);
    expect((await checkOutParticipant(signup.id)).success).toBe(false);
    expect(signup.status).toBe(status);
  }
  expect(writes).toBe(0);
});

test("both replays require authentication and project management access", async () => {
  signup.check_out_time = checkOut;
  for (viewer of [null, "someone-else"]) {
    expect((await checkInParticipant(signup.id)).success).toBe(false);
    const result = await checkOutParticipant(signup.id);
    expect(result.success).toBe(false);
    expect(result.checkOutTime).toBeUndefined();
  }
  expect(attempts).toBe(0);
});

test("database errors are not treated as successful races", async () => {
  failWrite = true;
  beforeWrite = { check_out_time: checkOut };
  expect((await checkOutParticipant(signup.id)).success).toBe(false);
  signup.check_in_time = signup.check_out_time = null;
  beforeWrite = { check_in_time: checkIn };
  expect((await checkInParticipant(signup.id)).success).toBe(false);
  expect(attempts).toBe(2);
  expect(revalidated).toEqual([]);
});
