import { beforeEach, expect, mock, test } from "bun:test";

const guest = {
  id: "guest",
  user_id: null,
  metadata: { adminModeration: { status: "flagged", notes: "legacy" } },
};
const profile = { id: "member", full_name: "Example volunteer" };
const moderation = {
  feedback_id: guest.id,
  status: "approved",
  notes: "reviewed",
  reviewed_by: "reviewer",
  reviewed_at: "2026-10-20T12:00:00Z",
};
type Table = "feedback" | "profiles" | "feedback_moderation";
let rows: Record<Table, unknown[]>;
let failures: Partial<Record<Table, { code: string }>>;
let role: string;
const reads: Table[] = [];
const errors = mock();
const getAuthUser = mock(async (_options: unknown) => ({
  user: { id: "viewer", app_metadata: { role } },
}));

function read(table: Table) {
  reads.push(table);
  const error = failures[table] ?? null;
  return { data: error ? null : rows[table], error };
}
const filter = mock(async (table: Table, _column: string, _ids: string[]) =>
  read(table),
);

mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/server", () => ({ createClient: mock() }));
mock.module("@/lib/supabase/auth-helpers", () => ({ getAuthUser }));
mock.module("@/lib/safe-console", () => ({ safeConsole: { error: errors } }));
mock.module("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from: (table: Table) => ({
      select: () => ({
        order: async (column: string, options: unknown) => {
          expect([column, options]).toEqual([
            "created_at",
            { ascending: false },
          ]);
          return read(table);
        },
        in: (column: string, ids: string[]) => filter(table, column, ids),
      }),
    }),
  }),
}));

const { getAllFeedback } = await import("./feedback");

beforeEach(() => {
  role = "super_admin";
  rows = { feedback: [guest], profiles: [], feedback_moderation: [moderation] };
  failures = {};
  reads.length = 0;
  errors.mockClear();
  filter.mockClear();
  getAuthUser.mockClear();
});

test("guest feedback skips profiles and keeps moderation and metadata fallbacks", async () => {
  rows.feedback.push({ ...guest, id: "legacy" }, { id: "new", user_id: null });
  const { data } = await getAllFeedback();
  expect(reads).toEqual(["feedback", "feedback_moderation"]);
  expect(filter).toHaveBeenCalledWith("feedback_moderation", "feedback_id", [
    "guest",
    "legacy",
    "new",
  ]);
  expect(
    data?.map((item) => [
      item.id,
      item.profiles,
      item.moderation_status,
      item.moderation_notes,
    ]),
  ).toEqual([
    ["guest", null, "approved", "reviewed"],
    ["legacy", null, "flagged", "legacy"],
    ["new", null, "pending", null],
  ]);
  expect(data?.[0]).toMatchObject({
    moderation_reviewed_by: moderation.reviewed_by,
    moderation_reviewed_at: moderation.reviewed_at,
  });
  expect(errors).not.toHaveBeenCalled();
});

test("mixed feedback looks up distinct users once and keeps the queue in order", async () => {
  rows.feedback.push(
    { id: "a", user_id: profile.id },
    { id: "b", user_id: "missing" },
    { id: "c", user_id: profile.id },
  );
  rows.profiles = [profile];
  const { data } = await getAllFeedback();
  expect(filter).toHaveBeenCalledTimes(2);
  expect(filter).toHaveBeenCalledWith("profiles", "id", [
    profile.id,
    "missing",
  ]);
  expect(
    data?.map((item) => [item.id, item.profiles, item.moderation_status]),
  ).toEqual([
    ["guest", null, "approved"],
    ["a", profile, "pending"],
    ["b", null, "pending"],
    ["c", profile, "pending"],
  ]);
});

test("non-admins are redirected before any reads", async () => {
  role = "member";
  await expect(getAllFeedback()).rejects.toThrow("/not-found");
  expect(getAuthUser).toHaveBeenCalledWith({ sensitive: true, checkMfa: true });
  expect(reads).toEqual([]);
});

test("an empty queue needs no enrichment", async () => {
  rows.feedback = [];
  expect(await getAllFeedback()).toEqual({ data: [] });
  expect(reads).toEqual(["feedback"]);
});

test("a failed feedback read stops before enrichment", async () => {
  failures.feedback = { code: "XX000" };
  expect(await getAllFeedback()).toEqual({ error: "Failed to fetch feedback" });
  expect(reads).toEqual(["feedback"]);
  expect(errors).toHaveBeenCalledWith(
    "Error fetching feedback:",
    failures.feedback,
  );
});

test("a profile read error is logged without dropping feedback or moderation", async () => {
  rows.feedback = [{ ...guest, user_id: profile.id }];
  failures.profiles = { code: "XX000" };
  const { data } = await getAllFeedback();
  expect(data?.[0]).toMatchObject({
    profiles: null,
    moderation_status: "approved",
  });
  expect(errors).toHaveBeenCalledWith(
    "Error fetching feedback profiles:",
    failures.profiles,
  );
});

for (const code of ["PGRST205", "XX000"]) {
  test(`moderation error ${code} preserves metadata and logs only unexpected failures`, async () => {
    failures.feedback_moderation = { code };
    const { data } = await getAllFeedback();
    expect(data?.[0]).toMatchObject({
      moderation_status: "flagged",
      moderation_notes: "legacy",
    });
    if (code === "PGRST205") expect(errors).not.toHaveBeenCalled();
    else
      expect(errors).toHaveBeenCalledWith(
        "Error fetching feedback moderation states:",
        failures.feedback_moderation,
      );
  });
}
