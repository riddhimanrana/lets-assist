import { beforeEach, expect, mock, test } from "bun:test";
import { Children, isValidElement } from "react";
import * as navigation from "next/navigation";
import { renderToStaticMarkup } from "react-dom/server";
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
let actorId = "actor";
let currentMetadata = metadata;
let mfaPending = false;
const readAuth = mock(async (options: { checkMfa?: boolean }) => ({
  user:
    options.checkMfa && mfaPending
      ? null
      : { id: actorId, user_metadata: currentMetadata },
  requiresMfa: mfaPending,
}));
mock.module("next/navigation", () => ({
  ...navigation,
  redirect: (path: string): never => {
    throw new Error(path);
  },
}));
mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: readAuth,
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
  actorId = "actor";
  currentMetadata = metadata;
  mfaPending = false;
  readAuth.mockClear();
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

const { default: LoginPage } = await import("./page");

async function savedInviteForm() {
  const page = await LoginPage({
    searchParams: Promise.resolve({ redirect: "/home" }),
  });
  const form = Children.toArray(page.props.children).find(
    (child) => isValidElement(child) && child.type === "form",
  );
  if (!isValidElement<{ action: () => Promise<never> }>(form))
    throw new Error("The login continuation did not render a form.");
  return { page, submit: form.props.action };
}

test("signed-in navigation offers the saved invitation and submits the normal paused and reopened affiliation flow", async () => {
  const { page, submit } = await savedInviteForm();
  const html = renderToStaticMarkup(page);
  expect(html).toContain("Continue with saved staff invitation");
  expect(html).toContain('<meta name="referrer" content="same-origin"');
  expect(html).not.toContain("saved-token");
  expect(redeem).not.toHaveBeenCalled();
  expect(readAuth).toHaveBeenLastCalledWith({
    sensitive: true,
    allowMfaPending: true,
  });

  redeem.mockResolvedValueOnce({ status: "paused", orgUsername: "test-org" });
  await expect(submit()).rejects.toThrow("/home?invite_status=paused");
  expect(update).not.toHaveBeenCalled();
  await expect(submit()).rejects.toThrow(
    "/organization/test-org?invite_status=success",
  );
  expect(readAuth).toHaveBeenLastCalledWith({
    sensitive: true,
    checkMfa: true,
  });
  expect(redeem).toHaveBeenLastCalledWith({
    userId: "actor",
    staffToken: "saved-token",
    orgUsername: "test-org",
  });
  expect(update).toHaveBeenCalledTimes(1);
});

test("a stale saved-invitation form revalidates the actor, organization, pending intent and MFA before effects", async () => {
  const { submit } = await savedInviteForm();
  actorId = "another";
  await expect(submit()).rejects.toThrow("/home");
  actorId = "actor";
  currentMetadata = { ...metadata, pending_staff_org_username: "different" };
  await expect(submit()).rejects.toThrow("/home");
  currentMetadata = {};
  await expect(submit()).rejects.toThrow("/home");
  await expect(
    LoginPage({ searchParams: Promise.resolve({ redirect: "/home" }) }),
  ).rejects.toThrow("/home");
  currentMetadata = metadata;
  mfaPending = true;
  await expect(submit()).rejects.toThrow("/auth/mfa?");
  expect(redeem).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

test("an explicit link cannot apply an unrelated saved invitation", async () => {
  await applyPostLoginAffiliations(null, null, true);
  expect(readAuth).toHaveBeenLastCalledWith({
    sensitive: true,
    checkMfa: true,
  });
  expect(redeem).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

test("a signed-in legacy staff link goes to a review without redeeming it", async () => {
  const token = "20000000-0000-4000-8000-000000000086";
  await expect(
    LoginPage({
      searchParams: Promise.resolve({ staff_token: token, org: "new-org" }),
    }),
  ).rejects.toThrow(`/organization/join/staff?token=${token}&org=new-org`);
  expect(redeem).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});
