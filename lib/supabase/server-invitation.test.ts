import { beforeEach, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";

const configurations: Array<{
  global?: { headers?: Record<string, string> };
  cookies: { getAll(): unknown };
}> = [];
const cookieValues = [{ name: "fictional-session", value: "fictional-value" }];
mock.module("next/headers", () => ({
  cookies: async () => ({ getAll: () => cookieValues, set: () => {} }),
}));
mock.module("@supabase/ssr", () => ({
  createServerClient: (
    _url: unknown,
    _key: unknown,
    options: (typeof configurations)[number],
  ) => {
    configurations.push(options);
    return {};
  },
}));
const { createClient } = await import("./server");
const create = createClient;
const token = "10000000-0000-4000-8000-000000000001";

beforeEach(() => configurations.splice(0));

test("invitation acceptance carries the exact token and retains request cookies", async () => {
  await create({ invitationToken: token });
  expect(configurations[0].global?.headers?.["x-invitation-token"]).toBe(token);
  expect(configurations[0].cookies.getAll()).toEqual(cookieValues);
});

test("invitation capability never leaks into the next ordinary client", async () => {
  await create({ invitationToken: token });
  await create();
  expect(
    configurations[1].global?.headers?.["x-invitation-token"],
  ).toBeUndefined();
});

test("concurrent invitation clients keep separate capabilities", async () => {
  const other = "20000000-0000-4000-8000-000000000002";
  await Promise.all([
    create({ invitationToken: token }),
    create({ invitationToken: other }),
  ]);
  expect(
    configurations
      .map((value) => value.global?.headers?.["x-invitation-token"])
      .sort(),
  ).toEqual([token, other]);
});

test("malformed invitation tokens fail before creating a database client", async () => {
  for (const invitationToken of [
    "",
    "not-a-token",
    `${token}\r\nOther: value`,
  ]) {
    await expect(create({ invitationToken })).rejects.toThrow(
      "Invalid invitation token",
    );
  }
  expect(configurations).toHaveLength(0);
});

test("only invitation acceptance uses the authenticated token client", () => {
  const base = `${process.cwd()}/app/organization/[id]/admin/server`;
  const action = readFileSync(`${base}/invitations.ts`, "utf8").split(
    "export async function getInvitationByToken",
  )[1];
  expect(action).toContain("return readInvitationPreview(token)");
  const lookup = readFileSync(
    new URL("../organization/invitation-preview.ts", import.meta.url),
    "utf8",
  );
  const acceptance = readFileSync(`${base}/acceptance.ts`, "utf8");
  expect(lookup).toContain("createInvitationPreviewClient(token)");
  expect(acceptance).toContain("createClient({ invitationToken: token })");
  for (const source of [lookup, acceptance]) {
    expect(source).toContain("isInvitationToken(token)");
    expect(source).toContain('.eq("token", token)');
  }
  expect(acceptance).toContain("signedInEmail !== invitedEmail");
});

test("public invitation lookup does not join the private inviter profile", () => {
  const lookup = readFileSync(
    new URL("../organization/invitation-preview.ts", import.meta.url),
    "utf8",
  );
  expect(lookup).not.toMatch(
    /invited_(?:profile_data|full_name|phone)|import_job_id|accepted_by|invited_by/u,
  );
  expect(lookup).not.toContain("inviter:profiles");
  expect(lookup).toContain("organization:organizations!");
});

test("invitation fixture cleanup removes memberships before their organization", () => {
  const cleanup = readFileSync(
    `${process.cwd()}/tests/e2e/csf/chapter-staff-invitation.spec.ts`,
    "utf8",
  ).split("} finally {")[1];
  const memberDelete = cleanup.indexOf('.from("organization_members")');
  const organizationDelete = cleanup.indexOf('.from("organizations")');
  expect(memberDelete).toBeGreaterThanOrEqual(0);
  expect(organizationDelete).toBeGreaterThan(memberDelete);
  expect(cleanup.slice(memberDelete, organizationDelete)).toContain(
    '.eq("organization_id", organizationId)',
  );
  expect(cleanup.slice(organizationDelete)).toContain(
    '.eq("id", organizationId)',
  );
  expect(cleanup).toContain(
    '"Remove only the isolated invitation memberships"',
  );
});
