import { beforeEach, expect, mock, test } from "bun:test";

const token = "20000000-0000-4000-8000-000000000086";
const expires_at = "2099-01-02T10:10:10Z";
const example = {
  email: "recipient@example.test",
  role: "member",
  status: "pending",
  expires_at,
  organization: [
    { name: "Fictional club", username: "fictional-club", logo_url: null },
  ],
  invited_full_name: "Imported name",
  invited_phone: "5550100",
  invited_profile_data: { privateNote: "fixture" },
};
let data: typeof example | null;
let error: unknown;
const filters: Array<[string, string]> = [];
const query = {
  select: (fields: string) => {
    expect(fields).not.toMatch(/invited_|\*/);
    return query;
  },
  eq: (key: string, value: string) => {
    filters.push([key, value]);
    return query;
  },
  gt: (key: string, value: string) => {
    filters.push([key, value]);
    return query;
  },
  maybeSingle: async () => ({ data, error }),
};
const connect = mock(() => ({ from: () => query }));
mock.module("server-only", () => ({}));
mock.module("@supabase/supabase-js", () => ({ createClient: connect }));
const { readInvitationPreview, accountEntryEmail } =
  await import("./invitation-preview");

beforeEach(() => {
  filters.length = 0;
  connect.mockClear();
  data = { ...example };
  error = null;
});
test("a fresh scoped invitation returns just its preview", async () => {
  expect(await readInvitationPreview(token)).toEqual({
    email: example.email,
    role: "member",
    status: "pending",
    expires_at,
    organization: example.organization[0],
  });
  expect(connect).toHaveBeenCalledWith(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      db: { retry: false },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { headers: { "x-invitation-token": token } },
    },
  );
  expect(filters).toEqual([
    ["token", token],
    ["status", "pending"],
    ["expires_at", expect.any(String)],
  ]);
  expect(await accountEntryEmail({ token }, "fictional-club")).toBe(
    example.email,
  );
  expect(await accountEntryEmail({ token }, "other")).toBeUndefined();
  expect(
    await accountEntryEmail({ token }, ["fictional-club"]),
  ).toBeUndefined();
});
test("canceled, expired, consumed or unavailable links never prefill signup", async () => {
  for (const status of ["cancelled", "accepted", "expired"]) {
    data = { ...example, status };
    expect(await accountEntryEmail({ token }, undefined)).toBeUndefined();
  }
  for (const deadline of ["2020-02-01T00:00:00Z", "invalid", ""]) {
    data = { ...example, expires_at: deadline };
    expect(await readInvitationPreview(token)).toBeNull();
  }
  data = null;
  expect(await readInvitationPreview(token)).toBeNull();
  data = example;
  error = { message: "transient" };
  expect(await readInvitationPreview(token)).toBeNull();
});
test("a malformed credential never reaches the database", async () => {
  expect(await readInvitationPreview("invalid")).toBeNull();
  expect(connect).not.toHaveBeenCalled();
});
