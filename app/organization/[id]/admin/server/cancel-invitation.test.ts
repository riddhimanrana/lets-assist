import { expect, mock, test } from "bun:test";

let status = "pending";
let changeDuringAdminCheck = false;
let changeAuthorized = true;
let writes = 0;
let restricted = false;
function invitationQuery() {
  const conditions: Record<string, unknown> = {};
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => {
      conditions[key] = value;
      return query;
    },
    single: async () => ({
      data: { organization_id: "org", status },
      error: null,
    }),
    update: () => {
      writes++;
      return query;
    },
    maybeSingle: async () => {
      const row: Record<string, string> = {
        id: "invitation",
        organization_id: "org",
        status,
      };
      if (
        !Object.entries(conditions).every(([key, value]) => row[key] === value)
      ) {
        return { data: null, error: null };
      }
      status = "cancelled";
      return { data: { id: row.id }, error: null };
    },
  };
  return query;
}
mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({
    user: {
      id: "actor",
      app_metadata: {
        account_access: { status: restricted ? "restricted" : "active" },
      },
    },
  }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: invitationQuery }),
}));
mock.module("./shared", () => ({
  isOrgAdmin: async () => {
    if (changeDuringAdminCheck) status = "accepted";
    return changeAuthorized;
  },
}));
const { cancelInvitation } = await import("./invitations");
test("a concurrent acceptance cannot be overwritten or reported as cancelled", async () => {
  status = "pending";
  changeDuringAdminCheck = true;
  changeAuthorized = true;
  expect(await cancelInvitation("invitation")).toEqual({
    success: false,
    error: "Couldn’t cancel this invitation. Refresh the list.",
  });
  expect(status).toBe("accepted");
});
test("a pending invitation can still be cancelled by its admin", async () => {
  status = "pending";
  changeDuringAdminCheck = false;
  changeAuthorized = true;
  expect(await cancelInvitation("invitation")).toEqual({ success: true });
  expect(status).toBe("cancelled");
});
test("an unauthorized cancellation cannot reach the write", async () => {
  status = "pending";
  changeDuringAdminCheck = false;
  changeAuthorized = false;
  writes = 0;
  expect((await cancelInvitation("invitation")).success).toBe(false);
  expect(writes).toBe(0);
});

test("a restriction added after the page opened stops a pending cancellation", async () => {
  status = "pending";
  changeDuringAdminCheck = false;
  changeAuthorized = true;
  const before = writes;
  restricted = true;
  try {
    expect((await cancelInvitation("invitation")).success).toBe(false);
    expect(status).toBe("pending");
    expect(writes).toBe(before);
  } finally {
    restricted = false;
  }
});
