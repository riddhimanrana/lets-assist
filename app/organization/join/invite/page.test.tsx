import { beforeEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AuthSessionMissingError } from "@supabase/supabase-js";
import type { InvitationPreviewRow } from "@/lib/organization/invitation-preview";

const token = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const recipient = "recipient@example.test";
const organization = {
  name: "Fictional school",
  username: "school",
  logo_url: null,
};
const pending = {
  email: recipient,
  status: "pending",
  role: "staff",
  accepted_by: null,
  expires_at: "2099-09-01T12:00:00Z",
  organization,
  invited_phone: "+12025550123",
  invited_profile_data: { name: "Private Name" },
  email_delivery_error: "private delivery receipt",
} satisfies InvitationPreviewRow & Record<string, unknown>;

let row: InvitationPreviewRow | null;
let user: { id: string; email: string } | null;
let authError: Error | null;
let readError: object | null;
const query = {
  select: mock((_columns: string) => query),
  eq: mock((_column: string, _value: string) => query),
  maybeSingle: async () => ({ data: row, error: readError }),
};
const createClient = mock(async (_options: unknown) => ({ from: () => query }));
mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/server", () => ({ createClient }));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user, error: authError }),
}));
mock.module("next/navigation", () => ({ useRouter: () => ({}) }));
const { getInvitationByToken } =
  await import("../../[id]/admin/server/invitations");
mock.module("@/app/organization/[id]/admin/actions", () => ({
  getInvitationByToken,
  acceptInvitation: mock(() => {
    throw new Error("Preview must not accept invitations");
  }),
}));
const { default: Page } = await import("./page");
const render = async (value: string | string[] = token) =>
  renderToStaticMarkup(
    await Page({ searchParams: Promise.resolve({ token: value }) }),
  );

beforeEach(() => {
  row = pending;
  user = null;
  readError = null;
  authError = null;
  createClient.mockClear();
  query.select.mockClear();
  query.eq.mockClear();
});

test("a signed-out student gets one scoped preview and no imported contact data", async () => {
  authError = new AuthSessionMissingError();
  const html = await render();
  expect(html).toContain("Fictional school");
  expect(createClient).toHaveBeenCalledTimes(1);
  expect(createClient).toHaveBeenCalledWith({ invitationToken: token });
  expect(query.eq).toHaveBeenCalledWith("token", token);
  expect(query.select.mock.calls[0][0]).not.toMatch(
    /\*|invited_|email_delivery/,
  );
  const params = new URLSearchParams({
    redirect: `/organization/join/invite?token=${token}`,
  });
  expect(html).toContain(`href="/login?${params}"`);
  expect(html).toContain(`href="/signup?${params}"`);
  const payload = JSON.stringify(await getInvitationByToken(token));
  for (const field of [
    recipient,
    "Private Name",
    pending.invited_phone,
    pending.email_delivery_error,
  ]) {
    expect(payload).not.toContain(field);
    expect(html).not.toContain(field);
  }
});

test("only the matching account sees the accept button", async () => {
  user = { id: "other", email: "other@example.test" };
  const wrong = await render();
  expect(wrong).toContain("Switch account");
  expect(wrong).toContain(user.email);
  expect(wrong).not.toContain(recipient);
  expect(wrong).not.toContain("Accept Invitation");
  user = { id: "actor", email: recipient.toUpperCase() };
  const ready = await render();
  expect(ready).toContain("Accept Invitation");
  expect(ready).not.toContain("Switch account");
  expect(ready).not.toContain("Decline");
});

test("accepted owners can revisit without rejoining or claiming a role", async () => {
  row = {
    ...pending,
    status: "accepted",
    accepted_by: "actor",
    expires_at: "2020-01-01T00:00:00Z",
  };
  const other = await render();
  expect(other).toContain("Invitation already accepted");
  expect(other).not.toContain("school");
  user = { id: "actor", email: recipient };
  const accepted = await render();
  expect(accepted).toContain('href="/organization/school"');
  expect(accepted).not.toContain("Accept Invitation");
});

test("expired and cancelled links explain the right recovery", async () => {
  row = { ...pending, expires_at: "2020-01-01T00:00:00Z" };
  expect(await render()).toContain("Invitation expired");
  row = { ...row, status: "cancelled" };
  expect(await render()).toContain("Invitation cancelled");
  row = { ...pending, status: "expired" };
  expect(await render()).toContain("Invitation expired");
});

test("lookup and authentication failures offer retry without an invalid-link diagnosis", async () => {
  authError = new Error("auth unavailable");
  expect(await render()).toContain("Try again");
  authError = null;
  readError = { code: "08006", message: "database unavailable" };
  const html = await render();
  expect(html).toContain("Try again");
  expect(html).not.toContain("Invitation Not Found");
  expect(html).not.toContain("database unavailable");
});

test("malformed, duplicate and missing link tokens require no lookup", async () => {
  for (const value of ["", "not-a-token", [token, token]]) {
    expect(await render(value)).toContain("Invitation Not Found");
  }
  expect(createClient).not.toHaveBeenCalled();
  row = null;
  expect(await render()).toContain("Invitation Not Found");
});
