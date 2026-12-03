import { describe, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/server", () => ({ createClient: mock() }));
const { isOrgAdmin } = await import("./shared");

describe("invitation administrator authorization", () => {
  for (const [role, status, allowed] of [
    ["admin", "active", true],
    ["admin", "inactive", false],
    ["admin", "removed", false],
    ["admin", "pending", false],
    ["admin", null, false],
    ["staff", "active", false],
    ["member", "active", false],
  ] as const) {
    test(`${role} with ${status} membership is ${allowed ? "allowed" : "denied"}`, async () => {
      const filters: Record<string, unknown> = {};
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => {
          filters[key] = value;
          return query;
        },
        single: async () => ({ data: { role, status }, error: null }),
      };
      const client = { from: () => query };
      expect(await isOrgAdmin(client as never, "org-a", "actor")).toBe(allowed);
      expect(filters).toEqual({ organization_id: "org-a", user_id: "actor" });
    });
  }

  test("an unavailable membership fails closed", async () => {
    const query = {
      select: () => query,
      eq: () => query,
      single: async () => ({ data: null, error: { code: "08006" } }),
    };
    expect(
      await isOrgAdmin({ from: () => query } as never, "org-a", "actor"),
    ).toBe(false);
  });
});
