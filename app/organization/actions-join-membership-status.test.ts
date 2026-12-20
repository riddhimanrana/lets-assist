import { beforeEach, expect, mock, test } from "bun:test";
let status: string | null = "active";
let readError = false;
let calls = 0;
let codeOwner = "fictional-org";
let rpcError = false;
let joinStatus = "already_member";
const filters: Record<string, unknown> = {};
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "fictional-user" } } }),
    },
  }),
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    rpc: async (name: string, values: Record<string, string>) => {
      expect(values.p_user_id).toBe("fictional-user");
      expect(values.p_join_code).toBe("654321");
      if (name === "join_reviewed_organization_with_code") {
        expect(values.p_organization_id).toBe("fictional-org");
        if (codeOwner !== values.p_organization_id)
          return { data: [], error: null };
      } else {
        expect(name).toBe("join_organization_with_code");
        expect(values.p_organization_id).toBeUndefined();
      }
      calls++;
      return {
        data: [
          {
            organization_id: "fictional-org",
            organization_username: "fictional-csf",
            join_status: joinStatus,
          },
        ],
        error: rpcError ? { message: "private query failed" } : null,
      };
    },
    from: (table: string) => {
      expect(table).toBe("organization_members");
      const q = {
        select: () => q,
        eq: (key: string, value: unknown) => {
          filters[key] = value;
          return q;
        },
        maybeSingle: async () => ({
          data: status ? { status } : null,
          error: readError ? { message: "unavailable" } : null,
        }),
      };
      return q;
    },
  }),
}));
mock.module("next/cache", () => ({ revalidatePath: () => {} }));
const { joinOrganization } = await import("./actions");
const { joinedOrganizationPath } = await import("./join/join-result");
beforeEach(() => {
  status = "active";
  calls = 0;
  codeOwner = "fictional-org";
  rpcError = false;
  readError = false;
  joinStatus = "already_member";
});
test("active returning members receive their scoped organization destination", async () => {
  expect(joinedOrganizationPath(await joinOrganization("654321"))).toBe(
    "/organization/fictional-csf",
  );
  expect(filters).toEqual({
    organization_id: "fictional-org",
    user_id: "fictional-user",
  });
});
test("pending and inactive memberships remain restricted on invite reentry", async () => {
  for (const value of ["pending", "inactive", "suspended"]) {
    status = value;
    const result = await joinOrganization("654321");
    expect(result.error).toContain("Contact an organization administrator");
    expect(joinedOrganizationPath(result)).toBeNull();
    expect(status).toBe(value);
  }
});
test("missing membership and failed reads never create a successful destination", async () => {
  status = null;
  expect(joinedOrganizationPath(await joinOrganization("654321"))).toBeNull();
  status = "active";
  readError = true;
  expect(joinedOrganizationPath(await joinOrganization("654321"))).toBeNull();
});
test("a joined result still requires current active membership", async () => {
  joinStatus = "joined";
  status = "inactive";
  expect(joinedOrganizationPath(await joinOrganization("654321"))).toBeNull();
  status = "active";
  expect(joinedOrganizationPath(await joinOrganization("654321"))).toBe(
    "/organization/fictional-csf",
  );
});

test("a confirmation cannot join a different organization or a switched account", async () => {
  const expected = {
    organizationId: "fictional-org",
    userId: "fictional-user",
  };
  for (const invalid of ["", "12345", "abc456", "1234567"])
    expect((await joinOrganization(invalid, expected)).error).toBeDefined();
  expect(
    (await joinOrganization("654321", { ...expected, userId: "other" })).error,
  ).toContain("account changed");
  codeOwner = "another-org";
  expect((await joinOrganization("654 321", expected)).error).toContain(
    "code has changed",
  );
  expect(calls).toBe(0);
  codeOwner = expected.organizationId;
  expect(
    joinedOrganizationPath(await joinOrganization("654-321", expected)),
  ).toBe("/organization/fictional-csf");
  expect(calls).toBe(1);
});
test("a database error is retryable, never mislabeled as a bad code", async () => {
  rpcError = true;
  const result = await joinOrganization("654321");
  expect(result.error).toContain("try again");
  expect(result.error).not.toContain("private");
  expect(joinedOrganizationPath(result)).toBeNull();
});
