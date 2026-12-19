import { beforeEach, expect, mock, test } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";

const calls: string[] = [];
const chunks: number[] = [];
const profile = (id: string) => ({
  id,
  username: id,
  full_name: "Public",
  avatar_url: null,
  trusted_member: true,
});
let failed = false;

mock.module("server-only", () => ({}));
mock.module("@/lib/profile/public", () => ({
  getPublicProfilesByIds: async (ids: string[]) => {
    chunks.push(ids.length);
    return { data: ids.map(profile), error: failed ? {} : null };
  },
}));
mock.module("@/lib/profile/visible", () => ({
  getOrganizationMemberProfiles: async (group: string, ids: string[]) => {
    calls.push(`verified:${group}`);
    return {
      data: ids
        .filter((id) => id === "one")
        .map((id) => ({ ...profile(id), full_name: "Visible to admin" })),
      error: null,
    };
  },
}));

const { readActiveMemberCount, readOrganizationMembers } =
  await import("./organization-member-read");

const member = (id: string, status = "active", organization_id = "ours") => ({
  id,
  user_id: id,
  joined_at: "2026-01-01",
  role: "member",
  status,
  organization_id,
});
const source = [
  member("one"),
  member("two", "inactive"),
  member("three", "removed"),
  member("four", "active", "other"),
];

function database(rows = source) {
  return {
    from(table: string) {
      calls.push(table);
      let data = rows;
      let head = false;
      const query = {
        select(fields: string, options: { head?: boolean }) {
          head = Boolean(options.head);
          if (head) expect(fields).toBe("id");
          return query;
        },
        eq(k: keyof (typeof data)[number], value: string) {
          data = data.filter((r) => r[k] === value);
          return query;
        },
        in(k: keyof (typeof data)[number], values: string[]) {
          data = data.filter((r) => values.includes(r[k]));
          return query;
        },
        gt(_: string, after: string) {
          data = data.filter((r) => r.id > after);
          return query;
        },
        order() {
          data = [...data].sort((a, b) => (a.id < b.id ? -1 : 1));
          return query;
        },
        async limit(n: number) {
          return { data: data.slice(0, n), count: data.length, error: null };
        },
        then(resolve: (response: unknown) => void) {
          if (!head) throw new Error("Expected a count-only read");
          resolve({ error: failed ? {} : null, count: data.length });
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
}

beforeEach(() => {
  calls.length = chunks.length = 0;
  failed = false;
});

test("only active memberships in this group count, without loading names", async () => {
  expect(await readActiveMemberCount(database(), "ours")).toBe(1);
  failed = true;
  expect(await readActiveMemberCount(database(), "ours")).toBeNull();
  expect(chunks).toEqual([]);
});

test("staff can find inactive seats while a member directory excludes them", async () => {
  for (const role of ["admin", "staff", "member"]) {
    const rows = await readOrganizationMembers(database(), "ours", role, false);
    expect(rows.map((row) => row.id)).toEqual(
      role === "member" ? ["one"] : ["one", "two"],
    );
    expect(rows[0].profiles).toEqual({
      id: "one",
      full_name: "Visible to admin",
      username: "one",
      avatar_url: null,
    });
  }
});

test("public readers use only the public membership view and public profile reader", async () => {
  const rows = await readOrganizationMembers(
    database([member("one")]),
    "ours",
    null,
    false,
  );
  expect(rows[0].profiles?.full_name).toBe("Public");
  expect(calls).toEqual(["organization_public_member_read_model"]);
});

test("remote preview identifiers cannot look up local identities", async () => {
  const rows = await readOrganizationMembers(database(), "ours", "admin", true);
  expect(rows[0].profiles?.full_name).toBe("Remote Member");
  expect(chunks).toEqual([]);
  expect(calls).toEqual(["organization_members"]);
});

test("a large list uses bounded profile requests and a read failure never becomes an empty directory", async () => {
  const large = Array.from({ length: 1010 }, (_, i) =>
    member(String(i).padStart(5, "0")),
  );
  const rows = await readOrganizationMembers(
    database(large),
    "ours",
    "admin",
    false,
  );
  expect(rows).toHaveLength(1010);
  expect(chunks).toEqual([200, 200, 200, 200, 200, 10]);
  failed = true;
  await expect(
    readOrganizationMembers(database(), "ours", "admin", false),
  ).rejects.toThrow("Member names");
});
