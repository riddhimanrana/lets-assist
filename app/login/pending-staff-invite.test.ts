import { beforeEach, expect, mock, test } from "bun:test";
import type { StaffInviteOutcome } from "@/lib/organization/staff-invite-outcome";

const redeem = mock(async (): Promise<StaffInviteOutcome> => ({
  status: "success",
  orgUsername: "test-org",
}));
const update = mock(async () => ({ error: null }));
const metadata: Record<string, string> = {
  pending_staff_token: "saved-token",
  pending_staff_org_username: "test-org",
  other_setting: "preserved",
};
let domainMatch = false;
mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: { id: "actor", user_metadata: metadata } }),
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    auth: {
      admin: {
        getUserById: async () => ({
          data: {
            user: {
              email: "staff@example.test",
              email_confirmed_at: "2026-12-01",
              user_metadata: metadata,
            },
          },
        }),
        updateUserById: update,
      },
    },
    rpc: async () => ({
      data: {
        status: domainMatch ? "joined" : "no_match",
        organization_id: "org-id",
        organization_name: "Test Org",
      },
    }),
  }),
}));
mock.module("@/lib/organization/staff-invite", () => ({
  applyStaffInviteForUser: redeem,
}));
const { applyPostLoginAffiliations } = await import("./actions");

beforeEach(() => {
  domainMatch = false;
  update.mockClear();
  redeem.mockClear();
});
test("a temporarily unavailable staff redemption preserves the saved intent for retry", async () => {
  redeem.mockResolvedValueOnce({ status: "paused", orgUsername: "test-org" });
  expect((await applyPostLoginAffiliations()).inviteOutcome?.status).toBe(
    "paused",
  );
  expect(update).not.toHaveBeenCalled();
  expect((await applyPostLoginAffiliations()).inviteOutcome?.status).toBe(
    "success",
  );
  expect(update).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith("actor", {
    user_metadata: {
      pending_staff_token: null,
      pending_staff_org_username: null,
    },
  });
});
test("an expired saved link clears the matching pending intent", async () => {
  redeem.mockResolvedValueOnce({
    status: "expired_token",
    orgUsername: "test-org",
  });
  expect((await applyPostLoginAffiliations()).inviteOutcome?.status).toBe(
    "expired_token",
  );
  expect(update).toHaveBeenCalledTimes(1);
});
test("handling a different explicit link leaves the saved intent for its own attempt", async () => {
  await applyPostLoginAffiliations("another-token", "test-org");
  expect(update).not.toHaveBeenCalled();
});
test("a partial link never pairs a new token with the saved organization", async () => {
  await applyPostLoginAffiliations("another-token");
  expect(redeem).toHaveBeenCalledWith({
    userId: "actor",
    staffToken: "saved-token",
    orgUsername: "test-org",
  });
});
test("a completed denial clears the matching saved intent", async () => {
  redeem.mockResolvedValueOnce({ status: "error", orgUsername: "test-org" });
  await applyPostLoginAffiliations();
  expect(update).toHaveBeenCalledTimes(1);
});
test("domain affiliation does not write an old copy of the pending staff link", async () => {
  domainMatch = true;
  await applyPostLoginAffiliations("different-token", "different-org");
  expect(update).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith("actor", {
    user_metadata: {
      auto_joined_org_id: "org-id",
      auto_joined_org_name: "Test Org",
    },
  });
});

test("an unconfirmed RPC outcome retains the matching signup for its next login", async () => {
  redeem.mockResolvedValueOnce({
    status: "error",
    orgUsername: "test-org",
    retryable: true,
  });
  await applyPostLoginAffiliations();
  expect(update).not.toHaveBeenCalled();
});
