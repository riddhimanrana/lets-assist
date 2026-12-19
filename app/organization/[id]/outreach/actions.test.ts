import { beforeEach, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));
const organizationId = "0af00000-0000-4000-8000-000000000001";
const projectId = "0af00000-0000-4000-8000-000000000002";
const actorId = "0af00000-0000-4000-8000-000000000003";
const primary = "river@example.net";
let signedIn = true;
let admin = true;
let reply: unknown;
const calls: { name: string; args: Record<string, unknown> }[] = [];
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({
    user: signedIn ? { id: actorId, email: primary } : null,
  }),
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
            : (reply ?? { recipientCount: 1 }),
        error: null,
      };
    },
  }),
}));
const actions = await import("./actions");
function form(fields: Record<string, string> = {}) {
  const value = new FormData();
  value.set("organizationId", organizationId);
  value.set("expectedAccountId", actorId);
  for (const [key, text] of Object.entries(fields)) value.set(key, text);
  return value;
}
beforeEach(() => {
  signedIn = true;
  admin = true;
  reply = undefined;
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
    expectedAccountId: actorId,
    expectedEmail: primary,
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

test("an event preference from another account, email or obsolete form cannot change consent", async () => {
  for (const expected of [
    { expectedAccountId: actorId, expectedEmail: "old@example.net" },
    { expectedAccountId: projectId, expectedEmail: primary },
    { expectedAccountId: "", expectedEmail: "" },
  ]) {
    const res = await actions.setMyOutreachPreference(
      form({ ...expected, requestId: projectId, subscribed: "true" }),
    );
    expect(res).toEqual({
      ok: false,
      error:
        "Your account or email address changed. Reload before trying again.",
    });
  }
  expect(
    (
      await actions.setMyOutreachPreference(
        form({ requestId: projectId, subscribed: "false" }),
      )
    ).ok,
  ).toBe(false);
  expect(calls).toHaveLength(0);
});

test("a switched admin cannot read or write from an old workspace", async () => {
  for (const expectedAccountId of ["", projectId]) {
    const stale = form({
      expectedAccountId,
      projectId,
      campaignId: projectId,
      audience: "contacts",
      requestId: projectId,
      consent: "true",
      importId: projectId,
      csv: "email\nriver@example.net",
    });
    for (const call of [
      actions.previewOutreachAudience,
      actions.draftOutreachAnnouncement,
      actions.listOutreachProjects,
      actions.confirmOutreachAnnouncement,
      actions.getOutreachHistory,
      actions.previewOutreachImport,
      actions.confirmOutreachImport,
    ]) {
      expect(await call(stale)).toEqual({
        ok: false,
        error: "Your account changed. Reload this page to manage outreach.",
      });
    }
  }
  expect(calls).toEqual([]);
});

test("a count check uses only the audience and returns a bounded count without a draft", async () => {
  const data = form({ projectId, audience: "members", body: "Personal note" });
  reply = { recipientCount: 24, emails: ["private@example.net"] };
  expect(await actions.previewOutreachAudience(data)).toEqual({
    ok: true,
    data: { recipientCount: 24 },
  });
  expect(calls[0].args.p_input).toEqual({ projectId, audience: ["members"] });
  reply = { recipientCount: -1 };
  expect((await actions.previewOutreachAudience(data)).ok).toBe(false);
});

test("draft and queue receipts are bounded, scoped, and safe to replay", async () => {
  const message = form({
    projectId,
    audience: "members",
    subject: "Invitation",
    body: "Come volunteer",
  });
  reply = {
    campaignId: organizationId,
    subject: "Invitation",
    body: "Come volunteer",
    recipientCount: 3,
  };
  expect((await actions.draftOutreachAnnouncement(message)).ok).toBe(false);
  expect(calls).toHaveLength(0);
  message.set("requestId", projectId);
  expect((await actions.draftOutreachAnnouncement(message)).ok).toBe(true);
  expect((await actions.draftOutreachAnnouncement(message)).ok).toBe(true);
  expect(calls[0].args).toEqual(calls[1].args);
  expect(calls[0].args).toMatchObject({
    p_org: organizationId,
    p_actor: actorId,
    p_input: { requestId: projectId },
  });
  const confirmation = form({ campaignId: organizationId });
  for (const bad of [
    {},
    { campaignId: projectId, queuedCount: 3 },
    { campaignId: organizationId, queuedCount: 10001 },
    { campaignId: organizationId, queuedCount: 0.5 },
  ]) {
    reply = bad;
    expect((await actions.confirmOutreachAnnouncement(confirmation)).ok).toBe(
      false,
    );
  }
  reply = { campaignId: organizationId, queuedCount: 0 };
  expect(await actions.confirmOutreachAnnouncement(confirmation)).toEqual({
    ok: true,
    data: { campaignId: organizationId, queuedCount: 0 },
  });
});

test("history exposes counts and message titles without internal recipient details", async () => {
  const campaign = {
    campaignId: projectId,
    projectId: null,
    subject: "Day of service",
    createdAt: "2026-08-08T05:02:00.000000+00:00",
    status: "queued" as const,
    queuedCount: 0,
    acceptedCount: 2,
    deliveredCount: 1,
    suppressedCount: 0,
    failedCount: 0,
    unknownCount: 0,
    recipientCount: 4,
  };
  reply = {
    campaigns: [
      { ...campaign, body: "private", draft_emails: ["private@example.org"] },
    ],
  };
  const res = await actions.getOutreachHistory(form());
  expect(res.ok && res.data.campaigns).toEqual([campaign]);
  reply = { campaigns: [{ ...campaign, deliveredCount: null }] };
  expect((await actions.getOutreachHistory(form())).ok).toBe(false);
});
