import { expect, test } from "bun:test";
import {
  getActiveOrganizationMembershipRole,
  hasActiveOrganizationAdminMembership,
  type OrganizationMembershipQueryClient,
} from "./active-membership";
import { readActiveOrganizationMembership } from "./read-active-membership";

function client(role: string | null, failed = false) {
  return {
    from(table: string) {
      expect(table).toBe("organization_members");
      const filters: Record<string, string> = {};
      const query = {
        select: () => query,
        eq(key: string, value: string) {
          filters[key] = value;
          return query;
        },
        async maybeSingle() {
          expect(filters).toEqual({
            organization_id: "org",
            user_id: "viewer",
            status: "active",
          });
          return {
            data: role ? { role, status: "active" } : null,
            error: failed ? { message: "Private database error" } : null,
          };
        },
      };
      return query;
    },
  } as unknown as OrganizationMembershipQueryClient;
}

test("a failed read grants no role even if a partial row came back", async () => {
  const db = client("admin", true);
  expect(await readActiveOrganizationMembership(db, "org", "viewer")).toEqual({
    role: null,
    error: true,
  });
  expect(
    await getActiveOrganizationMembershipRole(db, "org", "viewer"),
  ).toBeNull();
  expect(await hasActiveOrganizationAdminMembership(db, "org", "viewer")).toBe(
    false,
  );
});

test("a successful lookup retains existing role checks and distinguishes a missing membership", async () => {
  for (const role of ["admin", "staff", "member", "unknown", null] as const) {
    const db = client(role);
    const expected = role === "unknown" ? null : role;
    expect(await readActiveOrganizationMembership(db, "org", "viewer")).toEqual(
      {
        role: expected,
        error: false,
      },
    );
    expect(await getActiveOrganizationMembershipRole(db, "org", "viewer")).toBe(
      expected,
    );
    expect(
      await hasActiveOrganizationAdminMembership(db, "org", "viewer"),
    ).toBe(role === "admin");
  }
});
