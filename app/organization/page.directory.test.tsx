import { beforeEach, expect, mock, test } from "bun:test";

const schools = Array.from({ length: 1001 }, (_, index) => ({
  id: String(index).padStart(4, "0"),
  name: "School " + index,
  username: "school-" + index,
  verified: true,
  type: "school",
  show_members_publicly: index !== 0,
  public_member_count: 12,
}));
let unavailable = "";
let signedIn = true;
let fallbackReads = 0;
let pages = 0;
const scopes = new Map<string, string>();
const fields = new Set<string>();

function from(table: string) {
  if (table === "trusted_member") {
    const request = {
      select: () => request,
      eq: () => request,
      maybeSingle: async () => ({ data: null }),
    };
    return request;
  }
  const members = table === "organization_members";
  if (!members && table !== "organization_public_read_model")
    throw new Error("unexpected table");
  let cursor = "";
  let limit = 0;
  const query = {
    select(columns: string) {
      fields.add(columns);
      return query;
    },
    eq(key: string, value: string) {
      scopes.set(key, value);
      return query;
    },
    gt(_key: string, after: string) {
      cursor = after;
      return query;
    },
    order: () => query,
    limit(size: number) {
      limit = size;
      return query;
    },
    in(_key: string, ids: string[]) {
      fallbackReads++;
      return {
        data: schools.filter((row) => ids.includes(row.id)),
        error: null,
      };
    },
    then(resolve: (value: unknown) => void) {
      if (!members) pages++;
      if (unavailable === table && (members || cursor)) {
        resolve({ error: { message: "timeout" }, data: null });
        return;
      }
      const rows = members
        ? [{ id: "my-membership", organization_id: "1000", role: "member" }]
        : schools;
      resolve({
        count: cursor ? null : rows.length,
        data: rows.filter((row) => row.id > cursor).slice(0, limit),
        error: null,
      });
    },
  };
  return query;
}

mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from,
    rpc: async () => ({ data: false }),
    auth: {
      getUser: async () => ({
        data: { user: signedIn ? { id: "student" } : null },
      }),
    },
  }),
}));
mock.module("@/lib/supabase/preview-source", () => ({
  createRemoteReadonlyClient: () => ({ from }),
  getRemoteUserIdForLocalUser: () => "preview-student",
}));
mock.module("@/lib/supabase/preview-source.server", () => ({
  getServerPreviewSource: async () => "remote",
}));
mock.module("./OrganizationsDisplay", () => ({ default: () => null }));
const { default: page } = await import("./page");

beforeEach(() => {
  unavailable = "";
  signedIn = true;
  fallbackReads = 0;
  pages = 0;
  scopes.clear();
  fields.clear();
});

test("discovery finds the 1,001st school without a duplicate lookup or private fields", async () => {
  const { props } = await page();
  expect(pages).toBe(3);
  expect(fallbackReads).toBe(0);
  expect(props.organizations).toHaveLength(1001);
  expect(props.userMemberships).toEqual([
    { role: "member", organizations: schools.at(-1) },
  ]);
  expect(scopes.get("status")).toBe("active");
  expect(scopes.get("user_id")).toBe("preview-student");
  expect([...fields].join(",")).not.toMatch(/join_code|staff_token|\*/);
  expect(props.memberCounts["0000"]).toBeNull();
  expect(props.memberCounts["1000"]).toBe(12);
});

test("a failed second page keeps the student's school and marks discovery unavailable", async () => {
  unavailable = "organization_public_read_model";
  const { props } = await page();
  expect(props.organizations).toEqual([]);
  expect(props.directoryReadFailed).toBe(true);
  expect(props.membershipReadFailed).toBe(false);
  expect(props.userMemberships[0].organizations.name).toBe("School 1000");
  expect(fallbackReads).toBe(1);
});

test("an unavailable membership list is distinguished from a signed-out visitor", async () => {
  unavailable = "organization_members";
  const { props } = await page();
  expect(props.membershipReadFailed).toBe(true);
  expect(props.organizations).toHaveLength(1001);
  scopes.clear();
  signedIn = false;
  const guest = await page();
  expect(guest.props.membershipReadFailed).toBe(false);
  expect(scopes.has("user_id")).toBe(false);
});
