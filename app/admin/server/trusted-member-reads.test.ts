import { beforeEach, expect, mock, test } from "bun:test";
import { TRUST_REVIEW_PAGE_SIZE } from "@/lib/admin/trusted-applications";

let permitted = true;
let opened = 0;
let mode:
  | "complete"
  | "cut"
  | "duplicate"
  | "timeout"
  | "badcount"
  | "missing"
  | "profileError" = "complete";
const calls: Array<unknown[]> = [];

const source = Array.from({ length: 1003 }, (_, i) => ({
  id: "a" + i,
  user_id: "u" + i,
  name: "Person " + i,
  email: "contact" + i + "@local.test",
  status: null,
  created_at: "2026-01-10T12:00:00Z",
  reason: i ? "Fictional work" : null,
}));
const db = {
  from(table: string) {
    calls.push(["from", table]);
    const q = {
      select: (...args: unknown[]) => {
        calls.push(["select", ...args]);
        return q;
      },
      is: (...args: unknown[]) => {
        calls.push(["is", ...args]);
        return q;
      },
      eq: (...args: unknown[]) => {
        calls.push(["eq", ...args]);
        return q;
      },
      or: (expression: string) => {
        calls.push(["or", expression]);
        return q;
      },
      order: (...args: unknown[]) => {
        calls.push(["order", ...args]);
        return q;
      },
      limit: async (size: number) => {
        calls.push(["limit", size]);
        return { data: [], error: null };
      },
      range: async (start: number, end: number) => {
        calls.push(["range", start, end]);
        if (mode === "timeout") throw Error("fictional timeout");
        const data = source.slice(start, end + 1);
        if (mode === "cut") data.pop();
        if (mode === "duplicate") data[1] = data[0];
        return {
          data,
          count: mode === "badcount" ? null : source.length,
          error: null,
        };
      },
      in: async (key: string, ids: string[]) => {
        calls.push(["in", key, ids]);
        return {
          data:
            mode === "missing"
              ? []
              : ids.map((id) => ({
                  id,
                  email: id + "@local.test",
                  full_name: "Account " + id,
                  avatar_url: null,
                  username: null,
                })),
          error: mode === "profileError" ? { code: "08006" } : null,
        };
      },
    };
    return q;
  },
};
mock.module("./auth", () => ({
  checkSuperAdmin: async () => ({ isAdmin: permitted }),
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => {
    opened++;
    return db;
  },
}));
const { getTrustedMemberApplications, searchUsers } =
  await import("./trusted-members");
beforeEach(() => {
  permitted = true;
  opened = 0;
  mode = "complete";
  calls.length = 0;
});
test("authorization and input validation precede privileged directory work", async () => {
  permitted = false;
  expect((await getTrustedMemberApplications()).error).toBe("Unauthorized");
  expect((await searchUsers("something")).error).toBe("Unauthorized");
  permitted = true;
  for (const request of [
    { page: 0 },
    { page: 1.1 },
    { page: Infinity },
    { search: "*" },
    { search: "x".repeat(101) },
  ])
    expect((await getTrustedMemberApplications(request)).error).toBeTruthy();
  for (const input of ["A", "  ", "a*", "x".repeat(101)])
    expect((await searchUsers(input)).error).toBeTruthy();
  expect(opened).toBe(0);
});
test("the last page past 1000 fetches only its own accounts, separate from application contacts", async () => {
  const result = await getTrustedMemberApplications({
    status: "pending",
    page: 41,
  });
  expect(result.data?.map((row) => row.user_id)).toEqual([
    "u1000",
    "u1001",
    "u1002",
  ]);
  expect(result.data?.[0]).toMatchObject({
    email: "contact1000@local.test",
    profiles: { email: "u1000@local.test" },
  });
  expect(calls).toContainEqual([
    "range",
    1000,
    1000 + TRUST_REVIEW_PAGE_SIZE - 1,
  ]);
  expect(calls).toContainEqual(["is", "status", null]);
  expect(calls).toContainEqual(["order", "created_at", { ascending: true }]);
  expect(calls).toContainEqual(["order", "id", { ascending: true }]);
  expect(calls).toContainEqual(["in", "id", ["u1000", "u1001", "u1002"]]);
});
test("partial or invalid responses do not look like an empty queue", async () => {
  for (mode of [
    "cut",
    "timeout",
    "badcount",
    "duplicate",
    "profileError",
  ] as const) {
    const result = await getTrustedMemberApplications();
    expect(result.error).toBeTruthy();
    expect(result.data).toBeUndefined();
  }
  mode = "missing";
  const result = await getTrustedMemberApplications();
  expect(result.data?.[0]).toMatchObject({ profiles: null, reason: "" });
});
test("a page emptied by a concurrent decision keeps the total for navigation", async () => {
  expect(
    await getTrustedMemberApplications({ page: 42, status: "declined" }),
  ).toMatchObject({ data: [], total: 1003 });
  expect(calls).toContainEqual(["eq", "status", false]);
  expect(calls.some((x) => x[0] === "in")).toBe(false);
});
test("review filters and manual account lookup treat commas, quotes, percent and underscore as text", async () => {
  const term = 'O"Neil, (test)_100%';
  const pattern = JSON.stringify('%O"Neil, (test)\\_100\\%%');
  await getTrustedMemberApplications({
    status: "approved",
    search: "  " + term + "  ",
  });
  await searchUsers(term);
  expect(calls).toContainEqual(["eq", "status", true]);
  expect(calls).toContainEqual([
    "or",
    "name.ilike." + pattern + ",email.ilike." + pattern,
  ]);
  expect(calls).toContainEqual([
    "or",
    "full_name.ilike." +
      pattern +
      ",email.ilike." +
      pattern +
      ",username.ilike." +
      pattern,
  ]);
  expect(calls).toContainEqual(["limit", 5]);
});
