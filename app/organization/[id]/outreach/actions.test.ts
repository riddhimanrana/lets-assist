import { beforeEach, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));
const organizationId = "0af00000-0000-4000-8000-000000000001";
const projectId = "0af00000-0000-4000-8000-000000000002";
const actorId = "0af00000-0000-4000-8000-000000000003";
let signedIn = true;
let admin = true;
const calls: { name: string; args: Record<string, unknown> }[] = [];
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: signedIn ? { id: actorId } : null }),
}));
mock.module("@/lib/organization/active-membership", () => ({
  hasActiveOrganizationAdminMembership: async () => admin,
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return {
        data:
          name === "my_organization_outreach_preference"
            ? { subscribed: true, canSubscribe: true }
            : { recipientCount: 1 },
        error: null,
      };
    },
  }),
}));
const actions = await import("./actions");
function form(fields: Record<string, string> = {}) {
  const value = new FormData();
  value.set("organizationId", organizationId);
  for (const [key, text] of Object.entries(fields)) value.set(key, text);
  return value;
}
beforeEach(() => {
  signedIn = true;
  admin = true;
  calls.length = 0;
});
test("denied manager cannot preview addresses or queue mail", async () => {
  const data = form({
    csv: "email\nexample@example.net",
    campaignId: projectId,
  });
  signedIn = false;
  expect((await actions.previewOutreachImport(data)).ok).toBe(false);
  signedIn = true;
  admin = false;
  expect((await actions.confirmOutreachAnnouncement(data)).ok).toBe(false);
  expect(calls).toHaveLength(0);
});
test("audience uses verified actor, scoped project and enumerated groups", async () => {
  const data = form({ projectId, audience: "members", actorId: projectId });
  data.append("audience", "attendees");
  expect(await actions.previewOutreachAudience(data)).toEqual({
    ok: true,
    data: { recipientCount: 1 },
  });
  expect(calls[0]).toMatchObject({
    name: "manage_organization_outreach_campaign",
    args: {
      p_actor: actorId,
      p_org: organizationId,
      p_action: "preview",
      p_input: { projectId, audience: ["members", "attendees"] },
    },
  });
  data.append("audience", "all");
  expect((await actions.previewOutreachAudience(data)).ok).toBe(false);
  expect(calls).toHaveLength(1);
});
test("import confirmation requires affirmative consent", async () => {
  const data = form({ importId: projectId });
  expect((await actions.confirmOutreachImport(data)).ok).toBe(false);
  expect(calls).toHaveLength(0);
  data.set("consent", "true");
  await actions.confirmOutreachImport(data);
  expect(calls[0].args).toMatchObject({
    p_org: organizationId,
    p_actor: actorId,
    p_emails: null,
    p_import: projectId,
    p_consent: true,
  });
});
test("self-enrollment never trusts a supplied address or another user ID", async () => {
  admin = false;
  const data = form({
    subscribed: "true",
    requestId: projectId,
    email: "someone-else@example.net",
    actorId: projectId,
  });
  expect(await actions.setMyOutreachPreference(data)).toMatchObject({
    ok: true,
    data: { subscribed: true },
  });
  expect(calls[0]).toEqual({
    name: "my_organization_outreach_preference",
    args: {
      p_actor: actorId,
      p_org: organizationId,
      p_request: projectId,
      p_subscribed: true,
    },
  });
});
