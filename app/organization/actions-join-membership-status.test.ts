import { beforeEach, expect, mock, test } from "bun:test";
const target = {
  userId: "fictional-user",
  organizationId: "d1331902-0000-4000-8000-000000000001",
};
let allowed: boolean | null = true;
let outcome: "ok" | "failure" | "empty" | "mismatch" = "ok";
const calls: string[] = [];
let status: string | null = "active";
let readError = false;
let joinStatus = "already_member";
const filters: Record<string, unknown> = {};
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: { id: "fictional-user" }, error: null }),
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push(name);
      if (name === "consume_api_rate_limit") {
        expect(args.p_key).toMatch(/^organization-join:[a-f0-9]{64}$/);
        expect(args.p_window_seconds).toBe(300);
        return { data: [{ allowed }], error: null };
      }
      expect(name).toBe("join_confirmed_organization");
      expect(args).toEqual({
        p_join_code: "654321",
        p_organization_id: target.organizationId,
        p_user_id: target.userId,
      });
      if (outcome === "failure")
        return { data: null, error: { message: "Fictional failure" } };
      if (outcome === "empty") return { data: [], error: null };
      return {
        data: [
          {
            organization_id:
              outcome === "mismatch" ? "different" : target.organizationId,
            organization_username: "fictional-csf",
            join_status: joinStatus,
          },
        ],
        error: null,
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
const { joinOrganization, previewOrganizationJoin } = await import("./actions");
const { joinedOrganizationPath } = await import("./join/join-result");
beforeEach(() => {
  calls.length = 0;
  allowed = true;
  outcome = "ok";
  status = "active";
  readError = false;
  joinStatus = "already_member";
});
test("active returning members receive their scoped organization destination", async () => {
  expect(joinedOrganizationPath(await joinOrganization("654321", target))).toBe(
    "/organization/fictional-csf",
  );
  expect(filters).toEqual({
    organization_id: target.organizationId,
    user_id: "fictional-user",
  });
});
test("pending and inactive memberships remain restricted on invite reentry", async () => {
  for (const value of ["pending", "inactive", "suspended"]) {
    status = value;
    const result = await joinOrganization("654321", target);
    expect(result.error).toContain("Contact an organization administrator");
    expect(joinedOrganizationPath(result)).toBeNull();
    expect(status).toBe(value);
  }
});
test("missing membership and failed reads never create a successful destination", async () => {
  status = null;
  expect(
    joinedOrganizationPath(await joinOrganization("654321", target)),
  ).toBeNull();
  status = "active";
  readError = true;
  expect(
    joinedOrganizationPath(await joinOrganization("654321", target)),
  ).toBeNull();
});
test("a joined result still requires current active membership", async () => {
  joinStatus = "joined";
  status = "inactive";
  expect(
    joinedOrganizationPath(await joinOrganization("654321", target)),
  ).toBeNull();
  status = "active";
  expect(joinedOrganizationPath(await joinOrganization("654321", target))).toBe(
    "/organization/fictional-csf",
  );
});

test("missing review, switched account, malformed target or code never reach the write", async () => {
  for (const result of [
    await joinOrganization("654321"),
    await joinOrganization("654321", { ...target, userId: "previous-viewer" }),
    await joinOrganization("654321", { ...target, organizationId: "" }),
    await joinOrganization("6543219", target),
    await joinOrganization(null as unknown as string, target),
  ])
    expect(joinedOrganizationPath(result)).toBeNull();
  expect(calls).toEqual([]);
});
test("the same account limit guards enrollment and code review even on a malformed reply", async () => {
  for (allowed of [false, null]) {
    const enrolled = await joinOrganization("654321", target);
    expect(joinedOrganizationPath(enrolled)).toBeNull();
    const peek = await previewOrganizationJoin("654321");
    expect(peek.review).toBeUndefined();
    expect(peek.error).toContain(
      allowed === false ? "five minutes" : "check the join code",
    );
  }
  expect(calls).toEqual(Array(4).fill("consume_api_rate_limit"));
});
test("a reassigned code and a service failure get different, safe recovery messages", async () => {
  outcome = "empty";
  expect((await joinOrganization("654321", target)).error).toContain(
    "no longer valid",
  );
  outcome = "failure";
  expect((await joinOrganization("654321", target)).error).toContain(
    "confirm your membership",
  );
  outcome = "mismatch";
  expect(
    joinedOrganizationPath(await joinOrganization("654321", target)),
  ).toBeNull();
});
