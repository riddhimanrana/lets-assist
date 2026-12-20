import { beforeEach, describe, expect, mock, test } from "bun:test";
import { AuthSessionMissingError } from "@supabase/supabase-js";

const TOKEN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
let actor: {
  id: string;
  email?: string;
  user_metadata: Record<string, string>;
} | null;
let invitation: Record<string, unknown>;
let authError: Error | null;
let requiresMfa: boolean;
const getAuthUser = mock(async (_options: unknown) => ({
  user: actor,
  error: authError,
  requiresMfa,
}));
let readError: { code: string } | null;
const rpc = mock(async () => ({
  data: { status: "accepted", joined_now: false },
  error: null as unknown,
}));
const imports = mock(async () => {});
const query = {
  select: () => query,
  eq: () => query,
  single: async () => ({ data: invitation, error: readError }),
};
mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => query }),
}));
mock.module("@/lib/supabase/auth-helpers", () => ({ getAuthUser }));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({ rpc }),
}));
mock.module("./shared", () => ({ applyImportedProfileData: imports }));
const { acceptInvitation } = await import("./acceptance");

beforeEach(() => {
  actor = { id: "actor", email: "invitee@example.test", user_metadata: {} };
  authError = null;
  requiresMfa = false;
  getAuthUser.mockClear();
  invitation = {
    token: TOKEN,
    email: "Invitee@example.test",
    status: "pending",
    organization: { username: "fictional-org" },
  };
  readError = null;
  rpc.mockReset();
  rpc.mockResolvedValue({
    data: { status: "accepted", joined_now: false },
    error: null,
  });
  imports.mockClear();
});

describe("transactional invitation acceptance", () => {
  test("passes only the authenticated actor and bearer token to the atomic boundary", async () => {
    expect(await acceptInvitation(TOKEN)).toEqual({
      success: true,
      redirectUrl: "/organization/fictional-org",
    });
    expect(rpc).toHaveBeenCalledWith("accept_organization_invitation", {
      p_user_id: "actor",
      p_token: TOKEN,
    });
    expect(imports).toHaveBeenCalledTimes(1);
  });
  for (const status of [
    "invalid",
    "expired",
    "not_found",
    "email_mismatch",
    "membership_inactive",
  ]) {
    test(`database refusal ${status} never applies profile data`, async () => {
      rpc.mockResolvedValue({
        data: { status, joined_now: false },
        error: null,
      });
      expect((await acceptInvitation(TOKEN)).success).toBe(false);
      expect(imports).not.toHaveBeenCalled();
    });
  }
  test("lost response permits retry through the same transaction", async () => {
    rpc.mockResolvedValueOnce({
      data: null as never,
      error: { code: "08006" },
    });
    expect((await acceptInvitation(TOKEN)).success).toBe(false);
    invitation.status = "accepted";
    invitation.accepted_by = "actor";
    expect((await acceptInvitation(TOKEN)).success).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(imports).toHaveBeenCalledTimes(1);
  });
  test("accepted invitation belonging to another actor is refused", async () => {
    invitation.status = "accepted";
    invitation.accepted_by = "other";
    expect((await acceptInvitation(TOKEN)).success).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
  test("different email is refused before mutation", async () => {
    actor!.email = "other@example.test";
    const response = await acceptInvitation(TOKEN);
    expect(response.success).toBe(false);
    expect(response.error).toContain("email address");
    expect(response.error).not.toContain(invitation.email as string);
    expect(rpc).not.toHaveBeenCalled();
  });
  test("signed-out user is refused", async () => {
    actor = null;
    authError = new AuthSessionMissingError();
    expect((await acceptInvitation(TOKEN)).error).toContain("sign in");
    expect(rpc).not.toHaveBeenCalled();
  });
  test("the mutation checks for unfinished two-step verification", async () => {
    actor = null;
    requiresMfa = true;
    expect((await acceptInvitation(TOKEN)).error).toContain("two-step");
    expect(getAuthUser).toHaveBeenCalledWith({
      sensitive: true,
      checkMfa: true,
    });
    expect(rpc).not.toHaveBeenCalled();
  });
  test("auth outages offer a retry without claiming the user signed out", async () => {
    actor = null;
    authError = new Error("provider unavailable");
    expect((await acceptInvitation(TOKEN)).error).toContain("try again");
    expect(rpc).not.toHaveBeenCalled();
  });
  test("read failures do not trigger acceptance", async () => {
    readError = { code: "08006" };
    expect((await acceptInvitation(TOKEN)).success).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
  test("a missing organization cannot trigger a mutation before a broken redirect", async () => {
    invitation.organization = null;
    expect((await acceptInvitation(TOKEN)).success).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
  test("invalid token is refused", async () => {
    expect((await acceptInvitation("invalid")).success).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
  test("newly joined account keeps onboarding destination", async () => {
    actor!.user_metadata.created_at = new Date().toISOString();
    rpc.mockResolvedValue({
      data: { status: "accepted", joined_now: true },
      error: null,
    });
    expect((await acceptInvitation(TOKEN)).redirectUrl).toBe(
      "/home?next=%2Forganization%2Ffictional-org",
    );
  });
});
