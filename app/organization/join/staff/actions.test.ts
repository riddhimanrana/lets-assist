import { beforeEach, expect, mock, test } from "bun:test";
import * as navigation from "next/navigation";
import type { StaffInviteOutcome } from "@/lib/organization/staff-invite-outcome";
const token = "20000000-0000-4000-8000-000000000086";
const destination = `/organization/join/staff?token=${token}&org=fictional`;
let user: { id: string } | null;
let mfa = false;
const verify = mock(async () => ({ user, requiresMfa: mfa }));
const redeem = mock(async (): Promise<StaffInviteOutcome> => ({
  status: "success",
  orgUsername: "fictional",
}));
mock.module("server-only", () => ({}));
mock.module("next/navigation", () => ({
  ...navigation,
  redirect: (path: string): never => {
    throw new Error(path);
  },
}));
mock.module("@/lib/supabase/auth-helpers", () => ({ getAuthUser: verify }));
mock.module("@/lib/organization/staff-invite", () => ({
  applyStaffInviteForUser: redeem,
}));
const { acceptStaffInvitation } = await import("./actions");
const submit = () => acceptStaffInvitation("actor", token, "fictional");

beforeEach(() => {
  user = { id: "actor" };
  mfa = false;
  redeem.mockClear();
  verify.mockClear();
});

test("only a confirmed submission from the same actor asks the server to grant staff access", async () => {
  await expect(submit()).rejects.toThrow(
    "/organization/fictional?invite_status=success",
  );
  expect(verify).toHaveBeenCalledWith({ sensitive: true, checkMfa: true });
  expect(redeem).toHaveBeenCalledTimes(1);
  expect(redeem).toHaveBeenCalledWith({
    userId: "actor",
    orgUsername: "fictional",
    staffToken: token,
  });
});

test("a stale review, signed-out actor, incomplete MFA or invalid token cannot change access", async () => {
  await expect(
    acceptStaffInvitation("actor", "invalid", "fictional"),
  ).rejects.toThrow("/organization/join/staff");
  expect(verify).not.toHaveBeenCalled();
  user = null;
  await expect(submit()).rejects.toThrow(destination);
  user = { id: "other" };
  await expect(submit()).rejects.toThrow(destination);
  user = { id: "actor" };
  mfa = true;
  await expect(submit()).rejects.toThrow(
    "/auth/mfa?redirect=" + encodeURIComponent(destination),
  );
  expect(redeem).not.toHaveBeenCalled();
});

test("an unknown receipt stays recoverable and a revoked link fails closed", async () => {
  redeem.mockResolvedValueOnce({
    status: "error",
    orgUsername: "fictional",
    retryable: true,
  });
  await expect(submit()).rejects.toThrow(destination + "&retry=1");
  redeem.mockResolvedValueOnce({
    status: "invalid_token",
    orgUsername: "fictional",
  });
  await expect(submit()).rejects.toThrow("/organization/join/staff");
  expect(redeem).toHaveBeenCalledTimes(2);
});
